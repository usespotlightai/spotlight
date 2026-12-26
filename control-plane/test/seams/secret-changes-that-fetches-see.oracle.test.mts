// Which value goes to which host while people change a secret, also when a change lands in the middle of a fetch or of another change.
//
//   moved to another host and rotated in one update, while the egress of a run fetches  // → the old value for the old host, never one of the old and one of the new
//   two people read the secret, and both save a change                                  // → the first change stays, the second changes nothing and its person is told
//   deleted, then created again with no value                                           // → it awaits a value: the old one is gone
//   deleted and created again while a run goes on                                       // → what the run was granted before does not count for the new secret
import { CreateSecretHandler } from '@secrets/application/commands/handlers/create-secret.handler';
import { DeleteSecretHandler } from '@secrets/application/commands/handlers/delete-secret.handler';
import { SetSecretValueHandler } from '@secrets/application/commands/handlers/set-secret-value.handler';
import { UpdateSecretHandler } from '@secrets/application/commands/handlers/update-secret.handler';
import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import type { SecretSealingPort } from '@secrets/application/ports/secret-sealing.port';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { RunSecretFetches } from '@secrets/application/services/run-secret-fetches.service';
import { SecretInjection } from '@secrets/application/services/secret-injection.service';
import type { RunGrants } from '@secrets/domain/aggregates/run-grants.aggregate';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { SecretDefinitions } from '@secrets/infrastructure/definitions/secret-definitions';
import {
  accessFor,
  ADMIN,
  clockAt,
  fetchedFor,
  InMemoryCreates,
  InMemoryGrants,
  InMemorySecrets,
  InMemoryStore,
  SLUG,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const NAME = 'API_KEY';

const HOSTS = ['api.example.com', 'mcp.example.com'] as const;

type Host = (typeof HOSTS)[number];

const CHANGES = [
  'move',
  'rotate',
  'move and rotate',
  'hand over',
  'set value',
  'delete',
  'create',
  'create without value',
] as const;

type Change = (typeof CHANGES)[number];

type Step =
  | { readonly kind: 'alone'; readonly change: Change }
  // The change lands after the egress of a run has read the secret and before the run has its grants.
  | { readonly kind: 'during a fetch'; readonly change: Change }
  // Somebody else's change lands after this one has read the secret and before it is saved.
  | {
      readonly kind: 'overtaken';
      readonly change: Change;
      readonly by: Change;
    };

const STEPS: readonly Step[] = [
  ...CHANGES.map((change): Step => ({ kind: 'alone', change })),
  ...(['move', 'move and rotate', 'set value', 'delete'] as const).map(
    (change): Step => ({ kind: 'during a fetch', change }),
  ),
  ...(['move and rotate', 'set value', 'delete', 'create'] as const).flatMap(
    (change) =>
      (['move', 'rotate', 'set value', 'delete', 'create'] as const).map(
        (by): Step => ({ kind: 'overtaken', change, by }),
      ),
  ),
];

type History = readonly Step[];

// Three steps, of which one at most meets something else, or any two.
const HISTORIES: readonly History[] = sequences(STEPS, 3).filter(
  (steps) =>
    steps.length > 0 &&
    (steps.length < 3 ||
      steps.filter(({ kind }) => kind !== 'alone').length <= 1),
);

const other = (host: Host): Host => (host === HOSTS[0] ? HOSTS[1] : HOSTS[0]);

interface Stored {
  readonly host: Host;
  readonly value: string | null;
  // Terraform sets the value while there is a version of it.
  readonly version: number | null;
  // Which secret of this name it is: one created again is another one.
  readonly which: number;
}

type Secret = Stored | null;

// What an address or an egress gets: a host with its value, or nothing.
type Pair = string | null;

interface After {
  // Whether each change of the step was saved, in the order in which they were asked for.
  readonly saved: readonly boolean[];
  // What the egress of a run got whose fetch the change met.
  readonly met: Pair;
  readonly fetched: Pair;
  // What Spotlight injects in a request of its own to each host.
  readonly requests: readonly Pair[];
  // The same for a tool call of a run that was granted the secret before the first change and never again.
  readonly olderRun: readonly Pair[];
  // Whether Spotlight still stores a value of a secret that is gone.
  readonly leftOver: boolean;
}

const pairOf = (secret: Secret): Pair =>
  secret === null || secret.value === null
    ? null
    : `${secret.host} gets ${secret.value}`;

const FIRST: Stored = {
  host: HOSTS[0],
  value: 'made-up value 0',
  version: 1,
  which: 0,
};

// The secret after this change, or null where the change is refused or changes nothing.
const changed = (
  secret: Secret,
  change: Change,
  at: number,
): { readonly secret: Secret } | null => {
  const value = `made-up value ${at}`;

  if (change === 'create' || change === 'create without value') {
    return secret === null
      ? {
          secret:
            change === 'create'
              ? { host: HOSTS[0], value, version: at, which: at }
              : { host: HOSTS[0], value: null, version: null, which: at },
        }
      : null;
  }

  if (secret === null) {
    return null;
  }

  switch (change) {
    case 'move':
      return { secret: { ...secret, host: other(secret.host) } };
    case 'rotate':
      return { secret: { ...secret, value, version: at } };
    case 'move and rotate':
      return {
        secret: { ...secret, host: other(secret.host), value, version: at },
      };
    case 'hand over':
      return secret.version === null
        ? null
        : { secret: { ...secret, version: null } };
    case 'set value':
      return secret.version === null ? { secret: { ...secret, value } } : null;
    case 'delete':
      return { secret: null };
  }
};

const expectedOf = (steps: History): readonly After[] => {
  let secret: Secret = FIRST;
  let at = 1;

  return steps.map((step): After => {
    const before = secret;
    const saved: boolean[] = [];
    const lands = (change: Change) => {
      at += 1;
      const next = changed(secret, change, at);
      secret = next ? next.secret : secret;
      return next !== null;
    };

    if (step.kind === 'overtaken') {
      at += 1;
      const mine = at;
      const isPossible = changed(before, step.change, mine) !== null;
      const theirs = lands(step.by);
      // Who creates a secret has read none before, so only what is there in the end counts. Any other change is saved only on the secret as its person read it.
      const result =
        step.change === 'create'
          ? changed(secret, step.change, mine)
          : isPossible && !theirs
            ? changed(before, step.change, mine)
            : null;

      secret = result ? result.secret : secret;
      saved.push(result !== null, theirs);
    } else {
      saved.push(lands(step.change));
    }

    const now: Secret = secret;

    return {
      saved,
      met: step.kind === 'during a fetch' ? pairOf(before) : null,
      fetched: pairOf(now),
      requests: HOSTS.map((host) => (now?.host === host ? pairOf(now) : null)),
      olderRun: HOSTS.map((host) =>
        host === FIRST.host &&
        now?.host === FIRST.host &&
        now.which === FIRST.which
          ? pairOf(now)
          : null,
      ),
      leftOver: false,
    };
  });
};

const sealing: SecretSealingPort = {
  recipientOf: (key) => ({ key }),
  seal: (value) => value.revealed(),
};

// Runs what is planned once, just before the next grants are saved.
class GrantsMeeting extends InMemoryGrants {
  meeting: (() => Promise<unknown>) | null = null;

  override async save(grants: RunGrants): Promise<void> {
    const { meeting } = this;

    this.meeting = null;
    await meeting?.();
    await super.save(grants);
  }
}

const walked = async (steps: History): Promise<readonly After[]> => {
  const values = new InMemoryStore();
  const secrets = new InMemorySecrets(values);
  const grants = new GrantsMeeting();
  const changes = new RunGrantsChanges(grants);
  const fetches = new RunSecretFetches(changes, secrets, sealing);
  const injection = new SecretInjection(grants, changes, secrets);
  const access = accessFor(() => true);
  const definitions = new SecretDefinitions();
  const clock = clockAt();
  let overtaking: (() => Promise<unknown>) | null = null;
  const transaction: TransactionPort = {
    inTransaction: async (work) => {
      const first = overtaking;

      overtaking = null;
      await first?.();
      return work();
    },
  };
  const uses = { register: () => undefined, of: async () => [] };
  const locks = { lock: async () => {} };
  let ids = 0;
  const creating = new CreateSecretHandler(
    access,
    definitions,
    secrets,
    new InMemoryCreates(),
    { generate: () => `secret_${++ids}` },
    clock,
    transaction,
  );
  const updating = new UpdateSecretHandler(
    access,
    definitions,
    secrets,
    uses,
    locks,
    clock,
    transaction,
  );
  const deleting = new DeleteSecretHandler(
    access,
    secrets,
    uses,
    locks,
    transaction,
  );
  const setting = new SetSecretValueHandler(
    access,
    secrets,
    clock,
    transaction,
  );

  const bindings = (host: string) => [{ host }];
  let at = 1;

  const saving = async (
    work: Promise<{ readonly outcome: string } | null>,
  ): Promise<boolean> => {
    try {
      const done = await work;

      return ['created', 'updated', 'deleted', 'set'].includes(
        done?.outcome ?? 'gone',
      );
    } catch (error) {
      if (error instanceof ApplicationError || error instanceof DomainError) {
        return false;
      }
      throw error;
    }
  };

  const create = (value: number | null) =>
    creating.execute({
      workspaceId: WORKSPACE.value,
      actor: ADMIN,
      idempotencyKey: `create-${at}-key`,
      definition: {
        name: NAME,
        bindings: bindings(HOSTS[0]),
        ...(value === null
          ? {}
          : { valueWo: `made-up value ${value}`, valueWoVersion: value }),
      },
    });

  const change = async (kind: Change, mine: number): Promise<boolean> => {
    const read = await secrets.named(WORKSPACE, SecretName.of(NAME));

    switch (kind) {
      case 'create':
        return saving(create(mine));
      case 'create without value':
        return saving(create(null));
      case 'set value':
        return saving(
          setting.execute({
            slug: SLUG,
            name: NAME,
            value: `made-up value ${mine}`,
            actor: ADMIN,
          }),
        );
      case 'delete':
        return read
          ? saving(
              deleting.execute({
                secretId: read.id.value,
                expectedVersion: read.version,
                actor: ADMIN,
              }),
            )
          : false;
      case 'move':
      case 'rotate':
      case 'move and rotate':
      case 'hand over': {
        if (!read) {
          return false;
        }
        const host = read.bindings.hosts[0] ?? '';
        const moves = kind.startsWith('move');
        const version = kind.endsWith('rotate')
          ? mine
          : kind === 'hand over'
            ? null
            : (read.valueVersion?.value ?? null);
        const done = await saving(
          updating.execute({
            secretId: read.id.value,
            actor: ADMIN,
            expectedVersion: read.version,
            definition: {
              name: NAME,
              bindings: bindings(
                moves ? (HOSTS.find((each) => each !== host) ?? '') : host,
              ),
              // Terraform sends the value again with each update, also when its version stays.
              ...(version === null
                ? {}
                : {
                    valueWo: `made-up value ${mine}`,
                    valueWoVersion: version,
                  }),
            },
          }),
        );

        // An update that changes nothing is fine for its person, and saves nothing.
        return done && !(kind === 'hand over' && read.valueVersion === null);
      }
    }
  };

  const hasLeftOver = async (): Promise<boolean> => {
    for (let id = 1; id <= ids; id += 1) {
      const secretId = SecretId.of(`secret_${id}`);

      if (values.has(secretId) && (await secrets.withId(secretId)) === null) {
        return true;
      }
    }

    return false;
  };

  let runs = 0;
  const fetchedBy = async (runId: string): Promise<Pair> => {
    const { secrets: sent } = await fetchedFor(fetches, {
      workspaceId: WORKSPACE.value,
      runId,
      attempt: 1,
      injectedSecrets: [NAME],
      recipient: 'key',
      sharedEgress: null,
    });

    return sent.length === 0
      ? null
      : sent.map((each) => `${each.host} gets ${each.sealed}`).join();
  };
  const sentTo = async (
    host: Host,
    asking: Promise<InjectedSecrets>,
  ): Promise<Pair> => {
    try {
      const { injected } = await asking;

      return injected
        .map((each) => `${host} gets ${each.value.revealed()}`)
        .join();
    } catch (error) {
      if (error instanceof DomainError) {
        return null;
      }
      throw error;
    }
  };
  const each = async (
    ask: (request: {
      workspaceId: string;
      secrets: readonly string[];
      url: string;
    }) => Promise<InjectedSecrets>,
  ): Promise<readonly Pair[]> => {
    const pairs: Pair[] = [];

    for (const host of HOSTS) {
      pairs.push(
        await sentTo(
          host,
          ask({
            workspaceId: WORKSPACE.value,
            secrets: [NAME],
            url: `https://${host}/`,
          }),
        ),
      );
    }

    return pairs;
  };

  // The first secret, as Terraform created it, and a run that was granted it.
  await saving(
    creating.execute({
      workspaceId: WORKSPACE.value,
      actor: ADMIN,
      idempotencyKey: 'create-first-key',
      definition: {
        name: NAME,
        bindings: bindings(FIRST.host),
        valueWo: FIRST.value,
        valueWoVersion: FIRST.version,
      },
    }),
  );
  await fetchedBy('older run');

  const after: After[] = [];

  for (const step of steps) {
    const saved: boolean[] = [];
    let met: Pair = null;

    at += 1;
    if (step.kind === 'alone') {
      saved.push(await change(step.change, at));
    } else if (step.kind === 'during a fetch') {
      const mine = at;
      const landing = async () => {
        saved.push(await change(step.change, mine));
      };

      grants.meeting = landing;
      met = await fetchedBy(`run ${++runs}`);
      grants.meeting = null;
    } else {
      const mine = at;
      const theirs = ++at;
      const seconds: boolean[] = [];
      const overtake = async () => {
        seconds.push(await change(step.by, theirs));
      };

      overtaking = overtake;
      const first = await change(step.change, mine);

      // A change that was refused before it could be saved met nobody. The other one comes after it.
      if (seconds.length === 0) {
        overtaking = null;
        await overtake();
      }
      saved.push(first, ...seconds);
    }

    after.push({
      saved,
      met,
      fetched: await fetchedBy(`run ${++runs}`),
      requests: await each((request) => injection.forSpotlight(request)),
      olderRun: await each((request) =>
        injection.forRun({ ...request, runId: 'older run', attempt: 1 }),
      ),
      leftOver: await hasLeftOver(),
    });
  }

  return after;
};

const LAW = 'which value goes to which host';

const labelOf = (step: Step): string => {
  switch (step.kind) {
    case 'alone':
      return step.change;
    case 'during a fetch':
      return `${step.change} during a fetch`;
    case 'overtaken':
      return `${step.change}, overtaken by ${step.by}`;
  }
};

const at = (...labels: readonly string[]): number =>
  HISTORIES.findIndex(
    (steps) => steps.map(labelOf).join(' → ') === labels.join(' → '),
  );

oracleProperty({
  id: 'secret-changes-that-fetches-see',
  law: {
    statement:
      'A value goes only to the host that the secret had together with that value. A fetch that a change meets gets the host and the value from before the change, and every later one gets what is stored now: nothing while the secret awaits a value or is gone. Spotlight injects the value in a request only to the host of the secret at that moment. A run that was granted the secret for one host gets the value of now for that host while the secret is bound to it, also after it was bound elsewhere in between, but not for another host, and never for another secret that was created with the same name later. When somebody changes, sets or deletes a secret after another person read it and before that person saves, the second change is not saved and its person is told; the first one stays as it is. A person sets a value only while Terraform does not set it, and Terraform takes it back with a new version. With the same version the value that Terraform sends again does not count. A secret that is created again starts anew: with no value it awaits one, whatever value the deleted one had, and Spotlight stores that value no more.',
    authority:
      "run-secret-fetches.service.spec.ts: 'seals for a host only a value that the secret had while it was bound to that host'. secret-injection.service.spec.ts: 'injects the rotated value from the moment it is rotated', 'injects nothing for a host it was rebound away from since the grant' and 'injects nothing for a run it was not granted to'. secret.aggregate.spec.ts: 'rejects a change to a version no longer current', 'keeps its old value while valueWoVersion does not change, when it is bound again', 'rotates to the value sent when valueWoVersion changes', 'hands its value over when Terraform stops sending valueWoVersion', 'takes the value back when Terraform sends a valueWoVersion again', 'is refused while Terraform sets the value' and 'deletes the value Spotlight stored, and records who deleted it'.",
    limits:
      'One secret bound to one of two hosts, up to three changes after it was created, and at three changes only one of them meets a fetch or another change. The change that meets a fetch lands after the secret was read and before the grants are saved; one that lands earlier or later is the same as one before or after the fetch. The other change lands after the first person read the secret and before anything is saved. That the database reads a secret and its value in one statement, and saves both in one transaction, is in secret-values.e2e-spec.ts. Nothing uses the secret, so that a secret in use is not deleted is not here, and neither are values in the sandbox, prefixes, permissions, and the repeat of a create with the same key. What egress or a sandbox already has does not change. The repositories are in memory.',
  },
  owns: [
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.create',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.update',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.setValue',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.delete',
    'src/contexts/secrets/domain/aggregates/secret.aggregate.ts#Secret.valueWrite',
    'src/contexts/secrets/domain/value-objects/value-version.vo.ts#ValueVersion.same',
    'src/contexts/secrets/domain/value-objects/secret-grant.vo.ts#SecretGrant.equals',
    'src/contexts/secrets/application/commands/handlers/create-secret.handler.ts#CreateSecretHandler.execute',
    'src/contexts/secrets/application/commands/handlers/update-secret.handler.ts#UpdateSecretHandler.execute',
    'src/contexts/secrets/application/commands/handlers/set-secret-value.handler.ts#SetSecretValueHandler.execute',
    'src/contexts/secrets/application/commands/handlers/delete-secret.handler.ts#DeleteSecretHandler.execute',
    'src/contexts/secrets/application/services/run-secret-fetches.service.ts#RunSecretFetches.fetchSecrets',
    'src/contexts/secrets/application/services/secret-injection.service.ts#SecretInjection.forRun',
  ],
  histories: HISTORIES,
  label: (steps: History) => steps.map(labelOf).join(' → '),
  model: expectedOf,
  driver: noting(async (steps, observe) => {
    observe('after', await walked(steps));
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('after', LAW, seen(observations, 'after'), expected) ??
    pass,
  calibrations: [
    {
      name: 'the new value goes to the old host',
      law: LAW,
      history: { enumerated: at('move and rotate during a fetch') },
      corrupt: saying('after', [
        {
          saved: [true],
          met: 'api.example.com gets made-up value 2',
          fetched: 'mcp.example.com gets made-up value 2',
          requests: [null, 'mcp.example.com gets made-up value 2'],
          olderRun: [null, null],
          leftOver: false,
        },
      ]),
    },
    {
      name: 'the change of the second person is saved over the first',
      law: LAW,
      history: { enumerated: at('move and rotate, overtaken by move') },
      corrupt: saying('after', [
        {
          saved: [true, true],
          met: null,
          fetched: 'mcp.example.com gets made-up value 2',
          requests: [null, 'mcp.example.com gets made-up value 2'],
          olderRun: [null, null],
          leftOver: false,
        },
      ]),
    },
    {
      name: 'a run gets a new secret of the same name with an old grant',
      law: LAW,
      history: { enumerated: at('delete', 'create') },
      corrupt: saying('after', [
        {
          saved: [true],
          met: null,
          fetched: null,
          requests: [null, null],
          olderRun: [null, null],
          leftOver: false,
        },
        {
          saved: [true],
          met: null,
          fetched: 'api.example.com gets made-up value 3',
          requests: ['api.example.com gets made-up value 3', null],
          olderRun: ['api.example.com gets made-up value 3', null],
          leftOver: false,
        },
      ]),
    },
  ],
});
