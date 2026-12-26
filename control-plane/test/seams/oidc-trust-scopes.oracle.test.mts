// What somebody may do to an OIDC trust, by who asks and with which scopes.
//
//   a token with configure and trusts makes a trust with plan    // → done: configure includes plan
//   a token with plan and trusts makes a trust with configure    // → forbidden
//   a token with plan and trusts lowers a trust from configure to plan    // → forbidden: the trust grants more than the token has
import { CreateOidcTrustHandler } from '@identity/application/commands/handlers/create-oidc-trust.handler';
import { DeleteOidcTrustHandler } from '@identity/application/commands/handlers/delete-oidc-trust.handler';
import { UpdateOidcTrustHandler } from '@identity/application/commands/handlers/update-oidc-trust.handler';
import {
  CreateOidcTrustCommand,
  DeleteOidcTrustCommand,
  UpdateOidcTrustCommand,
} from '@identity/application/commands/oidc-trust.commands';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { OidcTrust } from '@identity/domain/aggregates/oidc-trust.aggregate';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { IssuedTokenGrant } from '@identity/domain/value-objects/issued-token-grant.vo';
import { OidcTrustDescription } from '@identity/domain/value-objects/oidc-trust-description.vo';
import { OidcTrustId } from '@identity/domain/value-objects/oidc-trust-id.vo';
import { OidcTrustKey } from '@identity/domain/value-objects/oidc-trust-key.vo';
import { TokenLifetime } from '@identity/domain/value-objects/token-lifetime.vo';
import { TokenScopes } from '@identity/domain/value-objects/token-scopes.vo';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import { WorkspaceTokenId } from '@identity/domain/value-objects/workspace-token-id.vo';
import { IdentityDefinitions } from '@identity/infrastructure/definitions/identity-definitions';
import type { IdempotentCreatesPort } from '@shared-kernel/application/ports/idempotent-creates.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import {
  PersonPrincipal,
  type Principal,
} from '@shared-kernel/domain/value-objects/principal.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { acme, ACME_ID, TrustsInMemory } from './oidc-trusts-in-memory';

const NOW = new Date('2026-09-12T09:00:00.000Z');

const LADDER = ['read', 'plan', 'configure'] as const;

const EXTRAS = ['secrets', 'runners', 'trusts'] as const;

type Scope = (typeof LADDER)[number] | (typeof EXTRAS)[number];

const choices = <T,>(items: readonly T[]): readonly (readonly T[])[] =>
  items.reduce<readonly (readonly T[])[]>(
    (so, item) => [...so, ...so.map((each) => [...each, item])],
    [[]],
  );

// Every set of scopes that a token may have: at least one of read, plan and configure, with any of the others.
const ALL_SCOPES: readonly (readonly Scope[])[] = choices<Scope>(LADDER)
  .filter((each) => each.length > 0)
  .flatMap((ladder) =>
    choices<Scope>(EXTRAS).map((extras) => [...ladder, ...extras]),
  );

const OF_A_TRUST: readonly (readonly Scope[])[] = [
  ['read'],
  ['plan'],
  ['configure'],
  ['read', 'secrets'],
  ['plan', 'runners'],
  ['read', 'trusts'],
  ['configure', 'trusts'],
  ['configure', 'secrets', 'runners', 'trusts'],
];

type Asker =
  | { readonly kind: 'person'; readonly name: 'leon' | 'ada' | 'max' | 'eve' }
  | {
      readonly kind: 'token';
      readonly scopes: readonly Scope[];
      readonly of: 'this workspace' | 'another workspace';
    };

// Older trusts may have a subject that names no owner.
type Stored = 'as today' | 'without an owner';

const STORED: readonly Stored[] = ['as today', 'without an owner'];

type Ask =
  | { readonly kind: 'create'; readonly wanted: readonly Scope[] }
  | {
      readonly kind: 'update';
      readonly from: readonly Scope[];
      readonly wanted: readonly Scope[];
      readonly was: Stored;
    }
  | {
      readonly kind: 'delete';
      readonly from: readonly Scope[];
      readonly was: Stored;
    };

interface History {
  readonly asker: Asker;
  readonly ask: Ask;
}

const ASKERS: readonly Asker[] = [
  ...(['leon', 'ada', 'max', 'eve'] as const).map((name): Asker => ({
    kind: 'person',
    name,
  })),
  ...ALL_SCOPES.map((scopes): Asker => ({
    kind: 'token',
    scopes,
    of: 'this workspace',
  })),
  {
    kind: 'token',
    scopes: ['configure', 'secrets', 'runners', 'trusts'],
    of: 'another workspace',
  },
];

const ASKS: readonly Ask[] = OF_A_TRUST.flatMap((wanted): readonly Ask[] => [
  { kind: 'create', wanted },
  ...STORED.flatMap((was): readonly Ask[] => [
    { kind: 'delete', from: wanted, was },
    ...OF_A_TRUST.map((from): Ask => ({ kind: 'update', from, wanted, was })),
  ]),
]);

const textOf = ({ asker, ask }: History): string => {
  const who =
    asker.kind === 'person'
      ? asker.name
      : `a token of ${asker.of} with ${asker.scopes.join(', ')}`;

  return ask.kind === 'create'
    ? `${who} makes a trust with ${ask.wanted.join(', ')}`
    : ask.kind === 'delete'
      ? `${who} deletes a trust ${ask.was} with ${ask.from.join(', ')}`
      : `${who} changes a trust ${ask.was} from ${ask.from.join(', ')} to ${ask.wanted.join(', ')}`;
};

// ---- What must become of it ----

// configure includes plan, plan includes read, and secrets, runners and trusts each include read and nothing else.
const includedIn = (scopes: readonly Scope[]): readonly Scope[] =>
  ([...LADDER, ...EXTRAS] as const).filter(
    (scope) =>
      scopes.includes(scope) ||
      scope === 'read' ||
      (scope === 'plan' && scopes.includes('configure')),
  );

const mayOf = (asker: Asker): readonly Scope[] | null => {
  if (asker.kind === 'token') {
    return asker.of === 'this workspace' ? includedIn(asker.scopes) : null;
  }

  return asker.name === 'eve'
    ? null
    : asker.name === 'max'
      ? ['read', 'plan']
      : [...LADDER, ...EXTRAS];
};

const mustBecome = ({ asker, ask }: History) => {
  const may = mayOf(asker);
  const touched = [
    ...(ask.kind === 'create' ? [] : ask.from),
    ...(ask.kind === 'delete' ? [] : ask.wanted),
  ];
  const isDone =
    may !== null &&
    may.includes('trusts') &&
    touched.every((each) => may.includes(each));
  const before = ask.kind === 'create' ? null : ask.from;
  const after = ask.kind === 'delete' ? null : ask.wanted;

  return {
    may,
    answer: isDone
      ? `${ask.kind}d`
      : may === null
        ? 'nothing there'
        : 'forbidden',
    scopes: isDone ? after : before,
  };
};

// ---- What does become of it ----

const principalOf = (asker: Asker): Principal =>
  asker.kind === 'person'
    ? PersonPrincipal.of(UserId.of(asker.name))
    : IssuedTokenGrant.principal({
        tokenId: WorkspaceTokenId.of('token_1'),
        workspaceId:
          asker.of === 'this workspace' ? ACME_ID : WorkspaceId.of('ws_2'),
        scopes: TokenScopes.named(asker.scopes),
        issuedBy: UserId.of('ada'),
      });

const DEFINITION = {
  key: 'github-main',
  issuer: 'https://token.actions.githubusercontent.com',
  audience: 'spotlight',
  subject: 'repo:acme/platform:*',
};

const trustWith = (scopes: readonly Scope[], was: Stored): OidcTrust =>
  OidcTrust.rehydrate({
    id: OidcTrustId.of('trust_1'),
    workspaceId: ACME_ID,
    key: OidcTrustKey.of(DEFINITION.key),
    workload: WorkloadRule.stored({
      ...DEFINITION,
      claims: {},
      ...(was === 'without an owner' ? { subject: 'https://*' } : {}),
    }),
    scopes: TokenScopes.named(scopes),
    lifetime: TokenLifetime.ofMinutes(15),
    description: OidcTrustDescription.of(''),
    createdBy: UserId.of('ada'),
    createdAt: NOW,
    version: 0,
    grantVersion: 0,
  });

const TRANSACTION = {
  inTransaction: <T,>(work: () => Promise<T>): Promise<T> => work(),
};

oracleProperty({
  id: 'oidc-trust-scopes',
  law: {
    statement:
      'A token may make, change or delete an OIDC trust only with the scope trusts, and only if it has every scope that the trust grants before and after. So nobody gets more through a trust than they have. Owners and admins may do all of it, members none, and to somebody suspended or a token of another workspace there is nothing. An older trust whose subject names no owner can be changed and deleted like any other.',
    authority:
      "oidc-trust.aggregate.spec.ts: 'grants no scope beyond those of a token creating or updating it', 'is deleted only by a caller whose scope ceiling has every scope it grants'. scope-ceiling.vo.spec.ts: 'grants whatever a person grants, since only an admin gets this far'.",
    limits:
      'Every set of scopes for the token that asks, and eight sets for the trust. A trust may live longer than the token that made it.',
  },
  owns: [
    'src/contexts/identity/application/commands/handlers/create-oidc-trust.handler.ts#CreateOidcTrustHandler.execute',
    'src/contexts/identity/application/commands/handlers/update-oidc-trust.handler.ts#UpdateOidcTrustHandler.execute',
    'src/contexts/identity/application/commands/handlers/delete-oidc-trust.handler.ts#DeleteOidcTrustHandler.execute',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.create',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.update',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.delete',
    'src/contexts/identity/domain/value-objects/scope-ceiling.vo.ts#ScopeCeiling.allows',
    'src/contexts/identity/domain/value-objects/token-scopes.vo.ts#TokenScopes.covers',
    'src/contexts/identity/domain/value-objects/token-scope.vo.ts#TokenScope.grants',
    'src/contexts/identity/domain/value-objects/permissions.vo.ts#Permissions.ofScopes',
    'src/contexts/identity/domain/value-objects/permissions.vo.ts#Permissions.ofRole',
  ],
  histories: ASKERS.flatMap((asker) =>
    ASKS.map((ask): History => ({ asker, ask })),
  ),
  label: textOf,
  resolve: (history: History) => history,
  model: mustBecome,
  driver: noting(async ({ asker, ask }, observe) => {
    const memory = new TrustsInMemory();
    const principal = principalOf(asker);
    const actor = Actor.of(principal, Client.named('web'));
    const access = new WorkspaceAccess(
      { rolesOf: async () => new Map() },
      partial<WorkspaceRepository>({ find: async () => acme() }),
      partial<TeamRepository>({}),
    );
    const definitions = new IdentityDefinitions();
    const permissions = await access.permissionsIn(ACME_ID, principal);

    if (ask.kind !== 'create') {
      await memory.trusts.add(trustWith(ask.from, ask.was));
    }

    const asked = () => {
      switch (ask.kind) {
        case 'create':
          return new CreateOidcTrustHandler(
            access,
            definitions,
            memory.trusts,
            partial<IdempotentCreatesPort>({
              reserve: async () => ({ kind: 'new' }),
              recordCreated: async () => {},
            }),
            { generate: () => 'trust_1' },
            { now: () => NOW, sleep: async () => {} },
            TRANSACTION,
          ).execute(
            new CreateOidcTrustCommand(ACME_ID.value, actor, 'key-1', {
              ...DEFINITION,
              scopes: ask.wanted,
            }),
          );
        case 'update':
          return new UpdateOidcTrustHandler(
            access,
            definitions,
            memory.trusts,
            TRANSACTION,
          ).execute(
            new UpdateOidcTrustCommand('trust_1', actor, 0, {
              ...DEFINITION,
              scopes: ask.wanted,
            }),
          );
        case 'delete':
          return new DeleteOidcTrustHandler(
            access,
            memory.trusts,
            TRANSACTION,
          ).execute(new DeleteOidcTrustCommand('trust_1', actor, 0));
      }
    };
    const answer = await asked();

    observe('asked', {
      may: permissions && [...permissions.scopes],
      answer: answer?.outcome ?? 'nothing there',
      scopes: memory.trust?.scopes.all.map((each) => each.value) ?? null,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'asked',
      'nobody grants more than they have',
      seen(observations, 'asked'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is answered',
      law: 'nobody grants more than they have',
      history: { enumerated: 0 },
      corrupt: saying('asked', null),
    },
  ],
});
