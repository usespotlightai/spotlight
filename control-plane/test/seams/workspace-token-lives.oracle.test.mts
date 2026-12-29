// How long tokens work: one that Ada made by hand, and those that a trust gives to a repository. Leon changes the trust in between.
//
//   the trust gets more scopes, the trust gets its first scopes back    // → the tokens it gave before stay ended
//   the trust is only described anew    // → they go on
//   Ada is suspended    // → they all go on, until somebody revokes them
import { ExchangeWorkloadTokenCommand } from '@identity/application/commands/exchange-workload-token.command';
import { DeleteOidcTrustHandler } from '@identity/application/commands/handlers/delete-oidc-trust.handler';
import { DeleteWorkspaceTokenHandler } from '@identity/application/commands/handlers/delete-workspace-token.handler';
import { ExchangeWorkloadTokenHandler } from '@identity/application/commands/handlers/exchange-workload-token.handler';
import { UpdateOidcTrustHandler } from '@identity/application/commands/handlers/update-oidc-trust.handler';
import {
  DeleteOidcTrustCommand,
  UpdateOidcTrustCommand,
} from '@identity/application/commands/oidc-trust.commands';
import { DeleteWorkspaceTokenCommand } from '@identity/application/commands/workspace-token.commands';
import { IssuedTokens } from '@identity/application/services/issued-tokens.service';
import { TokenAuthenticator } from '@identity/application/services/token-authenticator.service';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { OidcTrust } from '@identity/domain/aggregates/oidc-trust.aggregate';
import { WorkspaceToken } from '@identity/domain/aggregates/workspace-token.aggregate';
import { OidcTrustDeleted } from '@identity/domain/events/oidc-trust-deleted.event';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { OidcTrustDescription } from '@identity/domain/value-objects/oidc-trust-description.vo';
import { OidcTrustId } from '@identity/domain/value-objects/oidc-trust-id.vo';
import { OidcTrustKey } from '@identity/domain/value-objects/oidc-trust-key.vo';
import { ScopeCeiling } from '@identity/domain/value-objects/scope-ceiling.vo';
import { TokenDescription } from '@identity/domain/value-objects/token-description.vo';
import { TokenLifetime } from '@identity/domain/value-objects/token-lifetime.vo';
import { TokenName } from '@identity/domain/value-objects/token-name.vo';
import { TokenScopes } from '@identity/domain/value-objects/token-scopes.vo';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import { WorkspaceTokenId } from '@identity/domain/value-objects/workspace-token-id.vo';
import { IdentityDefinitions } from '@identity/infrastructure/definitions/identity-definitions';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { Client } from '@shared-kernel/domain/value-objects/client.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, upToFourSteps } from './histories';
import { QUIET } from './live-stream-in-memory';
import { acme, ACME_ID, TrustsInMemory } from './oidc-trusts-in-memory';

const STEPS = [
  'the repository asks for a token',
  'the trust gets more scopes',
  'the trust gets its first scopes back',
  'the trust is only described anew',
  'the trust is for another repository',
  'the trust is deleted',
  'the trust is deleted while the repository asks for a token',
  'the trust gets more scopes while the repository asks for a token',
  'the trust is for another repository while the repository asks for a token',
  'the tokens of a deleted trust are cleared away',
  'tokens that ran out are cleared away',
  'the token made by hand is revoked',
  'Ada is suspended',
  'fifteen minutes pass',
] as const;

type Step = (typeof STEPS)[number];

const LASTS_MINUTES = 15;

const BY_HAND_LASTS_MINUTES = 30;

// ---- What must become of it ----

interface Given {
  readonly scopes: string;
  // How often the trust had changed what it grants.
  readonly changes: number;
  readonly at: number;
  readonly kept: boolean;
}

interface Expected {
  readonly now: number;
  readonly byHand: boolean;
  readonly trust: {
    readonly scopes: 'plan' | 'configure';
    readonly repository: 'platform' | 'another';
    readonly changes: number;
  } | null;
  readonly given: readonly Given[];
  readonly isToClear: boolean;
}

const BEGUN: Expected = {
  now: 0,
  byHand: true,
  trust: { scopes: 'plan', repository: 'platform', changes: 0 },
  given: [{ scopes: 'plan', changes: 0, at: 0, kept: true }],
  isToClear: false,
};

const granting = (
  so: Expected,
  over: Partial<NonNullable<Expected['trust']>>,
): Expected => {
  if (!so.trust) {
    return so;
  }

  const next = { ...so.trust, ...over };
  const isSame =
    next.scopes === so.trust.scopes && next.repository === so.trust.repository;

  return {
    ...so,
    trust: { ...next, changes: so.trust.changes + (isSame ? 0 : 1) },
  };
};

const ranOut = (so: Expected, given: Given): boolean =>
  so.now >= given.at + LASTS_MINUTES;

const cleared = (
  so: Expected,
  isGone: (given: Given) => boolean,
): readonly Given[] =>
  so.given.map((each) => (isGone(each) ? { ...each, kept: false } : each));

const mustBecome = (so: Expected, step: Step): Expected => {
  switch (step) {
    case 'the repository asks for a token':
      return so.trust?.repository === 'platform'
        ? {
            ...so,
            given: [
              ...so.given,
              {
                scopes: so.trust.scopes,
                changes: so.trust.changes,
                at: so.now,
                kept: true,
              },
            ],
          }
        : so;
    case 'the trust gets more scopes':
      return granting(so, { scopes: 'configure' });
    case 'the trust gets its first scopes back':
      return granting(so, { scopes: 'plan' });
    case 'the trust is only described anew':
      return so;
    case 'the trust is for another repository':
      return granting(so, { repository: 'another' });
    case 'the trust is deleted':
    case 'the trust is deleted while the repository asks for a token':
      return { ...so, trust: null, isToClear: so.isToClear || !!so.trust };
    // The oracle's own rule: no spec says which scopes such a token has.
    case 'the trust gets more scopes while the repository asks for a token':
      return mustBecome(
        mustBecome(so, 'the trust gets more scopes'),
        'the repository asks for a token',
      );
    case 'the trust is for another repository while the repository asks for a token':
      return mustBecome(so, 'the trust is for another repository');
    case 'the tokens of a deleted trust are cleared away':
      return so.isToClear
        ? { ...so, given: cleared(so, () => true), isToClear: false }
        : so;
    case 'tokens that ran out are cleared away':
      return { ...so, given: cleared(so, (each) => ranOut(so, each)) };
    case 'the token made by hand is revoked':
      return { ...so, byHand: false };
    case 'Ada is suspended':
      return so;
    case 'fifteen minutes pass':
      return { ...so, now: so.now + 15 };
  }
};

const MAY: Readonly<Record<string, readonly string[]>> = {
  plan: ['read', 'plan'],
  configure: ['read', 'plan', 'configure'],
};

// ---- What does become of it ----

const START = new Date('2026-09-12T09:00:00.000Z');

const ISSUER = 'https://token.actions.githubusercontent.com';

const PLATFORM = 'repo:acme/platform:ref:refs/heads/main';

const hashOf = (token: string): string => token.padStart(64, '0');

const BY_HAND = '999';

class Tokens {
  readonly #memory = new TrustsInMemory();
  readonly #given: string[] = [];
  readonly #deleted: OidcTrustDeleted[] = [];
  #isAdaSuspended = false;
  #now = START;
  #issued = 0;

  readonly #clock = { now: () => this.#now, sleep: async () => {} };

  readonly #transaction = {
    inTransaction: <T,>(work: () => Promise<T>): Promise<T> => work(),
  };

  readonly #issuer = {
    issue: () => {
      this.#issued += 1;

      return { token: `${this.#issued}`, hash: hashOf(`${this.#issued}`) };
    },
    hash: hashOf,
  };

  readonly #access = new WorkspaceAccess(
    { rolesOf: async () => new Map() },
    partial<WorkspaceRepository>({
      find: async () => acme(this.#isAdaSuspended),
    }),
    partial<TeamRepository>({}),
  );

  static async begun(): Promise<Tokens> {
    const tokens = new Tokens();
    const { trusts, tokens: stored } = tokens.#memory;
    const ada = UserId.of('ada');
    const by = changeActorIn(ACME_ID, actorFor('ada'));

    await trusts.add(
      OidcTrust.create({
        id: OidcTrustId.of('trust_1'),
        workspaceId: ACME_ID,
        key: OidcTrustKey.of('github-main'),
        workload: WorkloadRule.of({
          issuer: ISSUER,
          audience: 'spotlight',
          subject: PLATFORM,
          claims: {},
        }),
        scopes: TokenScopes.named(['plan']),
        lifetime: TokenLifetime.ofMinutes(LASTS_MINUTES),
        description: OidcTrustDescription.of(''),
        createdBy: ada,
        scopeCeiling: ScopeCeiling.unlimited,
        by,
        now: START,
      }),
    );
    await stored.add(
      WorkspaceToken.issue({
        id: WorkspaceTokenId.of('by-hand'),
        workspaceId: ACME_ID,
        name: TokenName.of('terraform'),
        description: TokenDescription.of(''),
        scopes: TokenScopes.named(['configure']),
        expiresAt: new Date(START.getTime() + BY_HAND_LASTS_MINUTES * 60_000),
        hash: TokenHash.of(hashOf(BY_HAND)),
        issuedBy: ada,
        now: START,
        by,
      }),
    );
    await tokens.take('the repository asks for a token');

    return tokens;
  }

  async take(step: Step): Promise<void> {
    switch (step) {
      case 'the repository asks for a token':
        return this.#exchange();
      case 'the trust gets more scopes':
        return this.#update({ scopes: ['configure'] });
      case 'the trust gets its first scopes back':
        return this.#update({ scopes: ['plan'] });
      case 'the trust is only described anew':
        return this.#update({ description: `Described at ${this.#issued}` });
      case 'the trust is for another repository':
        return this.#update({ subject: 'repo:acme/another:*' });
      case 'the trust is deleted':
        return this.#delete();
      case 'the trust is deleted while the repository asks for a token':
        return this.#exchange(() => this.#delete());
      case 'the trust gets more scopes while the repository asks for a token':
        return this.#exchange(() => this.#update({ scopes: ['configure'] }));
      case 'the trust is for another repository while the repository asks for a token':
        return this.#exchange(() =>
          this.#update({ subject: 'repo:acme/another:*' }),
        );
      case 'the tokens of a deleted trust are cleared away':
        for (const each of this.#deleted.splice(0)) {
          await this.#clearing.revokeIssuedBy(each);
        }
        return;
      case 'tokens that ran out are cleared away':
        await this.#clearing.expireDue();
        return;
      case 'the token made by hand is revoked':
        await new DeleteWorkspaceTokenHandler(
          this.#access,
          this.#memory.tokens,
          this.#transaction,
        ).execute(
          new DeleteWorkspaceTokenCommand('by-hand', actorFor('leon'), 0),
        );
        return;
      case 'Ada is suspended':
        this.#isAdaSuspended = true;
        return;
      case 'fifteen minutes pass':
        this.#now = new Date(this.#now.getTime() + 15 * 60_000);
    }
  }

  // What the holder of each token may do in the workspace, and which tokens are still kept.
  async end() {
    const authenticator = new TokenAuthenticator(
      this.#memory.tokens,
      this.#memory.trusts,
      this.#issuer,
      this.#clock,
    );
    const may = async (bearer: string): Promise<readonly string[] | null> => {
      const principal = await authenticator.authenticate(bearer);
      const permissions = principal
        ? await this.#access.permissionsIn(ACME_ID, principal)
        : null;

      return permissions && [...permissions.scopes];
    };

    return {
      byHand: await may(BY_HAND),
      given: await Promise.all(this.#given.map(may)),
      kept: this.#given.map((bearer) =>
        this.#memory.stored.some((each) => each.hash.value === hashOf(bearer)),
      ),
    };
  }

  get #clearing(): IssuedTokens {
    return new IssuedTokens(
      this.#memory.tokens,
      this.#clock,
      this.#transaction,
      entriesApart(() => this.#now).apart,
    );
  }

  async #exchange(meanwhile?: () => Promise<void>): Promise<void> {
    const given = await new ExchangeWorkloadTokenHandler(
      this.#memory.trusts,
      this.#memory.tokens,
      {
        verify: async (_, expected) => {
          await meanwhile?.();

          return {
            issuer: expected.issuer,
            subject: PLATFORM,
            audiences: [expected.audience],
            customClaims: {},
          };
        },
      },
      {
        within: (_, work) => work(),
        withinFresh: (_, work) => work(),
      },
      { generate: () => `token_${this.#issued}` },
      this.#issuer,
      this.#clock,
      this.#transaction,
      QUIET,
    ).execute(
      new ExchangeWorkloadTokenCommand(
        'trust_1',
        'signed by GitHub',
        Client.named('web'),
      ),
    );

    if (given) {
      this.#given.push(given.token);
    }
  }

  async #update(over: Readonly<Record<string, unknown>>): Promise<void> {
    const { trust } = this.#memory;

    if (!trust) {
      return;
    }

    const updated = await new UpdateOidcTrustHandler(
      this.#access,
      new IdentityDefinitions(),
      this.#memory.trusts,
      this.#transaction,
    ).execute(
      new UpdateOidcTrustCommand('trust_1', actorFor('leon'), trust.version, {
        key: trust.key.value,
        issuer: trust.workload.issuer.value,
        audience: trust.workload.audience.value,
        subject: trust.workload.subject.value,
        scopes: trust.scopes.all.map((each) => each.value),
        lifetimeMinutes: trust.lifetime.minutes,
        description: trust.description.value,
        ...over,
      }),
    );

    if (updated?.outcome !== 'updated') {
      throw new Error(`The trust was not updated: ${JSON.stringify(updated)}`);
    }
  }

  async #delete(): Promise<void> {
    await new DeleteOidcTrustHandler(
      this.#access,
      this.#memory.trusts,
      this.#transaction,
    ).execute(
      new DeleteOidcTrustCommand(
        'trust_1',
        actorFor('leon'),
        this.#memory.trust?.version ?? 0,
      ),
    );
    this.#deleted.push(
      ...this.#memory.events
        .splice(0)
        .filter((each) => each instanceof OidcTrustDeleted),
    );
  }
}

oracleProperty({
  id: 'workspace-token-lives',
  law: {
    statement:
      'A token that a trust gave works until it runs out, and only while the trust is there and has granted the same ever since: a change of its scopes or of who it is for ends it at once and for good, also when the change is undone. A repository that asks while the trust changes gets what the trust grants after the change: a token that works, or none. A token made by hand works until it runs out or is revoked. Both keep their first scopes, and go on when the person who made them is suspended. Clearing away takes no token that still works.',
    authority:
      "oidc-trust.aggregate.spec.ts: 'still grants a token only while it grants what it did when the token was issued', 'still grants the tokens it issued when only its description changes', 'cuts the tokens it issued when what it grants changes'. exchange-workload-token.handler.spec.ts: 'issues nothing through a trust deleted, or changed to deny the workload, while it was verified'. The dialog for suspending somebody: 'Anyone who has a copy can keep using it.'",
    limits:
      'One trust, one token made by hand and four steps after the trust gave its first token. Of the sequences of four steps, only those in which each of the first three changes something in the model. So a step that wrongly changes something hidden, which shows only two or more steps later, can be missed. That a repository gets a token with the new scopes when the trust gets them while it asks is a rule of this oracle; no spec says so. The signature of the workload is taken for granted. The database is a stand-in, so it is checked that an exchange goes by the trust as it is after the workload was verified, but not that it waits for a lock.',
  },
  owns: [
    'src/contexts/identity/application/services/token-authenticator.service.ts#TokenAuthenticator.authenticate',
    'src/contexts/identity/application/services/issued-tokens.service.ts#IssuedTokens.revokeIssuedBy',
    'src/contexts/identity/application/services/issued-tokens.service.ts#IssuedTokens.expireDue',
    'src/contexts/identity/application/commands/handlers/exchange-workload-token.handler.ts#ExchangeWorkloadTokenHandler.execute',
    'src/contexts/identity/domain/services/token-authentication.ts#TokenAuthentication.authenticates',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.update',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.issueFor',
    'src/contexts/identity/domain/aggregates/oidc-trust.aggregate.ts#OidcTrust.stillGrants',
    'src/contexts/identity/domain/aggregates/workspace-token.aggregate.ts#WorkspaceToken.isActiveAt',
    'src/contexts/identity/domain/aggregates/workspace-token.aggregate.ts#WorkspaceToken.isStillValidFor',
    'src/contexts/identity/domain/aggregates/workspace-token.aggregate.ts#WorkspaceToken.expire',
  ],
  histories: upToFourSteps(STEPS, BEGUN, mustBecome),
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const end = steps.reduce(mustBecome, BEGUN);

    return {
      byHand:
        end.byHand && end.now < BY_HAND_LASTS_MINUTES ? MAY.configure : null,
      given: end.given.map((each) =>
        each.kept && !ranOut(end, each) && each.changes === end.trust?.changes
          ? MAY[each.scopes]
          : null,
      ),
      kept: end.given.map((each) => each.kept),
    };
  },
  driver: noting(async (steps, observe) => {
    const tokens = await Tokens.begun();

    for (const step of steps) {
      await tokens.take(step);
    }

    observe('end', await tokens.end());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'end',
      'a token works while what gave it stands',
      seen(observations, 'end'),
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
      name: 'no token is known',
      law: 'a token works while what gave it stands',
      history: { enumerated: 0 },
      corrupt: saying('end', null),
    },
  ],
});
