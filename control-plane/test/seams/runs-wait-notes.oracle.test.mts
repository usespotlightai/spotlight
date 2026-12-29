// What a queued run says it waits for, as the pool and the hosts of its workspace change.
//
//   a run with a secret; its pool is full; the pool loses its egress    // → no pool matches, no longer a full pool
//   its pool is full; the pool has room, but provisioning fails         // → nothing, while Spotlight waits to try again
import type { RunnerPoolsPort } from '@runners/application/ports/runner-pools.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type { SandboxesPort } from '@runners/application/ports/sandboxes.port';
import type { ReviewWorkProvisioningPort } from '@runs/application/ports/review-work-provisioning.port';
import type { RunFactsReaderPort } from '@runs/application/ports/run-facts-reader.port';
import type { WaitingRun } from '@runs/application/ports/run-waits.port';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { ProvisionFailures } from '@runs/application/services/provision-failures.service';
import { ProvisionWork } from '@runs/application/services/provision-work.service';
import { RunReadModel } from '@runs/application/services/run-read-model.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// Off: the workspace has only the platform pool, and the operator disabled it.
type PushPool = 'none' | 'full' | 'failing' | 'off';

const HOSTS = ['none', 'online', 'offline', 'lacking'] as const;

// The push pool of the workspace, whether it names an egress, and the only host of its pull pool. A host that is lacking is online, and its image does not have the harness of the run.
interface World {
  readonly pool: PushPool;
  readonly egress: boolean;
  readonly host: (typeof HOSTS)[number];
}

const WORLDS: readonly World[] = HOSTS.flatMap((host): World[] => [
  { pool: 'none', egress: false, host },
  ...(['full', 'failing'] as const).flatMap((pool) =>
    [false, true].map((egress) => ({ pool, egress, host })),
  ),
]);

const WORLDS_OFF: readonly World[] = HOSTS.flatMap((host) =>
  [false, true].map((egress): World => ({ pool: 'off', egress, host })),
);

const HARNESS = 'claude-code';

interface History {
  readonly secret: boolean;
  // One for each hour. Spotlight looks at the queue once in each.
  readonly hours: readonly World[];
}

interface Said {
  readonly reason: string;
  // The hour in which the reason was first noted.
  readonly since: number;
  readonly hosts: readonly string[] | null;
  // The harness that no online host has in the run's image.
  readonly harness: string | null;
}

const reasonIn = (world: World, secret: boolean): string | null => {
  const poolCould = world.pool !== 'none' && (world.egress || !secret);
  const poolFits = poolCould && world.pool !== 'off';

  if (poolFits && world.pool === 'failing') {
    return null;
  }
  if (world.host === 'online') {
    return 'hosts-pull';
  }
  if (poolFits) {
    return 'no-pool-has-room';
  }

  return {
    none: poolCould ? 'platform-pool-disabled' : 'no-pool-matches',
    offline: 'hosts-offline',
    lacking: 'harness-unavailable',
  }[world.host];
};

const expectedOf = ({ secret, hours }: History): readonly (Said | null)[] => {
  let last: { reason: string; since: number } | null = null;

  return hours.map((world, hour) => {
    const reason = reasonIn(world, secret);

    if (reason === null) {
      return null;
    }

    last = last?.reason === reason ? last : { reason, since: hour };

    return {
      ...last,
      hosts: reason === 'hosts-offline' ? ['dev-host'] : null,
      harness: reason === 'harness-unavailable' ? HARNESS : null,
    };
  });
};

const START = Date.UTC(2026, 11, 20);
const HOUR = 60 * 60_000;

const WORKSPACE = WorkspaceId.of('ws_1');

const RUN = RunId.of('run_1');

const queued = (secret: boolean): Run =>
  Run.enqueue({
    id: RUN,
    workspaceId: WORKSPACE,
    harness: HarnessId.of(HARNESS),
    ...orderedFor.holdingTurn('task_1', 0),
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
      ...(secret ? { injectedSecrets: ['LINEAR_API_KEY'] } : {}),
    }),
  });

const OFFER = {
  workspaceId: WORKSPACE,
  labels: RunnerOffer.none(),
  images: null,
  allowsSecrets: true,
  allowsReviewWork: true,
};

const offersIn = ({ pool, egress, host }: World) => ({
  pools:
    pool === 'none' || pool === 'off'
      ? []
      : [
          {
            ...OFFER,
            poolId: 'pool_1',
            key: 'burst',
            platform: false,
            egress,
          },
        ],
  disabledPlatformPools:
    pool === 'off'
      ? [{ ...OFFER, allowsSecrets: false, allowsReviewWork: false, egress }]
      : [],
  hostOffers:
    host === 'none'
      ? []
      : [
          {
            ...OFFER,
            egress: true,
            quiet:
              host === 'offline'
                ? { hosts: ['dev-host'], since: new Date(START - HOUR) }
                : null,
            unstartable: [],
            startable: [],
            defaultImages:
              host === 'offline'
                ? []
                : [
                    {
                      state: 'ready' as const,
                      harnesses: [
                        HarnessId.of(host === 'online' ? HARNESS : 'codex'),
                      ],
                    },
                  ],
          },
        ],
});

const walked = async ({
  secret,
  hours,
}: History): Promise<readonly (Said | null)[]> => {
  let run = queued(secret);
  let saves = 0;
  let world = hours[0];
  let now = new Date(START);
  let runners = 0;
  // As the ledger keeps it: the time stays while the reason stays.
  let noted: (WaitingRun & { readonly since: Date }) | null = null;
  const clock = { now: () => now, sleep: async () => {} };
  const runs = partial<RunRepository>({
    findById: async () => run,
    save: async (saved: Run) => {
      saved.pullEvents();
      run = saved;
      saves += 1;
    },
    withExpiredReservations: async () => [],
  });
  const provisioner = new ProvisionWork(
    runs,
    {
      awaiting: async (_workspace, at) => ({
        waiting: run.provisionableAt(at, true)
          ? [
              {
                id: run.id,
                workspaceId: run.workspaceId,
                priority: run.priority,
                createdAt: run.createdAt,
                queuedAt: run.queuedAt,
                state: run.state,
                claimableFrom: run.requeueCount.claimableFrom,
                reserved: run.reservation !== null,
                provisioning: run.provisioning,
                tags: run.tags,
                placement: run.placement,
                harness: run.harness,
                usesSecrets: run.usesSecrets,
                injectsSecrets: run.injectsSecrets,
                exclusive: run.policy.exclusive,
                requester: run.requester,
              },
            ]
          : [],
        leasedRequesters: [],
      }),
      queuesAwaiting: async (at) =>
        run.provisionableAt(at, true)
          ? [
              {
                workspaceId: WORKSPACE,
                fingerprint: { runs: `run_1:${saves}`, leasedRequesters: '' },
              },
            ]
          : [],
    },
    partial<ReviewWorkProvisioningPort>({
      awaiting: async () => ({ waiting: [], next: null }),
      expired: async () => [],
      workspacesAwaiting: async () => [],
    }),
    partial<RunnerPoolsPort>({
      offersIn: async () => offersIn(world),
      roomIn: async () => (world.pool === 'full' ? 0 : null),
      imageRoomsIn: () => [],
    }),
    partial<RunnersPort>({
      provision: async () => ({
        outcome: 'failed',
        kind: 'unreachable',
        detail: 'Connection refused.',
      }),
    }),
    partial<SandboxesPort>({ liveKeysIn: async () => [] }),
    new ProvisionFailures(runs),
    { generate: () => `runner_${++runners}` },
    clock,
    partial<LoggerPort>({ info: () => {} }),
    {
      note: async (waiting, at) => {
        for (const each of waiting) {
          noted = {
            ...each,
            since: noted?.reason === each.reason ? noted.since : at,
          };
        }
      },
      clear: async () => {
        noted = null;
      },
    },
    partial<HeldHarnessKeys>({ of: async () => [] }),
    entriesApart(() => clock.now()).apart,
  );
  const readModel = new RunReadModel(
    partial<RunFactsReaderPort>({
      runs: async () => [run],
      waits: async () => (noted ? [noted] : []),
      archives: async () => [],
    }),
    partial<HarnessHoldRepository>({ in: async () => [] }),
    clock,
  );
  const all: (Said | null)[] = [];

  for (const [hour, each] of hours.entries()) {
    world = each;
    now = new Date(START + hour * HOUR);
    await provisioner.due();

    const { waiting } = (await readModel.of([RUN]))[0];

    all.push(
      waiting && {
        reason: waiting.reason,
        since: (waiting.since.getTime() - START) / HOUR,
        hosts: waiting.quiet?.hosts ?? null,
        harness: waiting.harness?.value ?? null,
      },
    );
  }

  return all;
};

const nameOf = ({ pool, egress, host }: World): string =>
  `${pool === 'none' ? 'no pool' : pool === 'off' ? `the platform pool, disabled, with${egress ? '' : 'out'} egress` : `${pool} pool with${egress ? '' : 'out'} egress`} and ${host === 'none' ? 'no host' : `a host ${host}`}`;

oracleProperty({
  id: 'runs-wait-notes',
  law: {
    statement:
      'Each time Spotlight looks at the queue, a queued run says why it waits now, not why it waited before. A run with a secret counts only a push pool that names an egress, and any host. If an online host could take the run, it waits for a host to pull it. Otherwise it waits for room in the push pool that fits it. If none does and an online host does not have the harness of the run, it waits for a host that has it, and names the harness. If the host is offline, it waits for that host, and if there is none, it says that the platform pool is off when the operator disabled that pool and it could take the run, whether or not it may use secrets, and otherwise that no pool matches. While Spotlight waits to provision it again after a failure, it says nothing. It has waited since the reason was first noted, until another reason is.',
    authority:
      "run-waits.port.ts: 'A run waits since the reason was first noted, until the reason changes or the run is queued again.' pool-choice.spec.ts: 'says no pool matches when no pool or host could take the work at all', 'says so when only that pool could take the work, also when the operator allows it no such work', 'says the pools are full when a pool fits the work' and 'says the pools are full when a pool of its own fits the work and no online host can take it'. provision-work.service.spec.ts: 'leaves alone a run with injected secrets where no pool names an egress, and says that no pool matches' and 'reads the queue again when the hosts of an offer go quiet'. run-waiting.spec.ts: 'names the harness of a run that waits for a host that has it' and 'says no earlier reason while a failed provision backs off, and says it again once that is over'.",
    limits:
      'One run, one push pool of the workspace itself and one pull pool with one host, for at most three hours. The platform pool is only there disabled, in place of the push pool, and then for at most two hours, and no pool, host or run names labels or images. A push pool with room always fails to provision, and is tried again an hour later. The ledger is one in memory that keeps the time as the port says, and what reads the queue is in memory too; database tests cover the real ones. For a moment after a back-off, before Spotlight looks at the queue again, the run can say its old reason once more; no history reads it then. Reservations, claims, harness holds and a run that is queued again are left to plain tests, and so are runs that Spotlight does not read, as when another run of the same requester works or a sandbox holds their key: they keep the last reason.',
  },
  owns: [
    'src/contexts/runs/application/services/provision-work.service.ts#ProvisionWork.due',
    'src/contexts/runs/domain/value-objects/run-waiting.ts#currentWait',
    'src/contexts/runs/domain/services/pool-choice.ts#waitReasonFor',
    'src/contexts/runs/domain/services/pool-choice.ts#poolChoiceFor',
  ],
  histories: [
    ...sequences(WORLDS, 3),
    ...sequences([...WORLDS, ...WORLDS_OFF], 2).filter((hours) =>
      hours.some((world) => world.pool === 'off'),
    ),
  ]
    .filter((hours) => hours.length > 0)
    .flatMap((hours) => [false, true].map((secret) => ({ secret, hours }))),
  label: ({ secret, hours }: History) =>
    `a run with${secret ? '' : 'out'} a secret: ${hours.map(nameOf).join('; ')}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('said', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'why the run waits, each hour',
      seen(observations, 'said'),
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
      name: 'it says nothing while no pool matches',
      law: 'why the run waits, each hour',
      history: { enumerated: 0 },
      corrupt: saying('said', [null]),
    },
    {
      name: 'it still says the pool is full while Spotlight waits to provision again',
      law: 'why the run waits, each hour',
      history: {
        enumerated:
          'a run without a secret: full pool with egress and no host; failing pool with egress and no host',
      },
      corrupt: saying('said', [
        { reason: 'no-pool-has-room', since: 0, hosts: null, harness: null },
        { reason: 'no-pool-has-room', since: 0, hosts: null, harness: null },
      ]),
    },
    {
      name: 'it says that no pool matches while the disabled platform pool could take the run',
      law: 'why the run waits, each hour',
      history: {
        enumerated:
          'a run without a secret: the platform pool, disabled, with egress and no host',
      },
      corrupt: saying('said', [
        { reason: 'no-pool-matches', since: 0, hosts: null, harness: null },
      ]),
    },
  ],
});
