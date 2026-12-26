// Which hosts get a runner when they ask for one, as other runners of the same pool come and go.
//
//   a pool of 1 run: one asks; one asks                      // → started, then full
//   a pool of 1 run: two ask at once                         // → one is started, the other finds the pool full
//   a pool of 1 run and an idle sandbox: one asks into it    // → started, as the sandbox held the slot already
import { AsyncLocalStorage } from 'node:async_hooks';

import type { ProvisionCallsPort } from '@runners/application/ports/provision-calls.port';
import type { ProvisionSecretsPort } from '@runners/application/ports/provision-secrets.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import { FullPools } from '@runners/application/services/full-pools';
import { Runners } from '@runners/application/services/runners.service';
import { UnreadyImages } from '@runners/application/services/unready-images';
import {
  aHost,
  aPullPool,
  aTrust,
  HOST_ID,
  POOL_ID,
  TRUST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { aSandbox } from '@runners/domain/aggregates/sandbox.fake-spec';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const MINUTE = 60_000;

const TIME_TO_CLAIM = MINUTE;

// Who asks for a runner, or what else happens. Those of one step ask at the same moment.
const ASKING = {
  'one asks': ['a host'],
  'two ask at once': ['a host', 'a host'],
  'one asks into the idle sandbox': ['into the idle sandbox'],
  'one asks into the idle sandbox as another asks': [
    'into the idle sandbox',
    'a host',
  ],
  'one asks into a sandbox with a run in it': ['into a busy sandbox'],
  'one asks for an image that its host does not serve': ['for another image'],
  'a host of another pool asks': ['a host of another pool'],
  'a host on an old release asks': ['a host on an old release'],
} as const;

type Asks = keyof typeof ASKING;

type Asker = (typeof ASKING)[Asks][number];

const CHANGES = [
  'the first runner leaves',
  'the first runner that waits outside a sandbox takes a run',
  'a minute passes',
  'the pool is deleted',
] as const;

type Step = Asks | (typeof CHANGES)[number];

const isAsking = (step: Step): step is Asks => step in ASKING;

const named = <Name extends string>(record: Record<Name, unknown>): Name[] =>
  Object.keys(record).filter((each): each is Name => each in record);

// How many runs the pool may have at once: any number for one with no limit, and for a trust.
const SOURCES = {
  'a pool of 1 run': 1,
  'a pool of 2 runs': 2,
  'a pool with no limit': null,
  'a trust': null,
} as const;

type Source = keyof typeof SOURCES;

interface History {
  readonly source: Source;
  readonly idle: boolean;
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = named(SOURCES).flatMap((source) =>
  [false, true].flatMap((idle) =>
    sequences<Step>([...named(ASKING), ...CHANGES], 3).map((steps) => ({
      source,
      idle,
      steps,
    })),
  ),
);

interface Seen {
  // What each of those that asked was told, in the order in which they asked.
  readonly told: readonly string[];
  // The runners that Spotlight has kept since the start, those that left not among them.
  readonly runners: readonly string[];
}

// ---- The rules ----

interface Known {
  readonly id: string;
  readonly inSandbox: boolean;
  readonly works: boolean;
  // It counts until then. A run lasts longer than any history here.
  readonly until: number;
}

const expectedOf = ({ source, idle, steps }: History): readonly Seen[] => {
  const most = SOURCES[source] ?? Infinity;
  let deleted = false;
  let now = 0;
  let count = 0;
  let runners: readonly Known[] = [];

  // The idle sandbox takes a slot, and the first runner in it takes that same one.
  const slotsOf = (all: readonly Known[]): number => {
    const alive = all.filter((each) => each.until > now);
    const inside = alive.filter((each) => each.inSandbox).length;

    return alive.length - inside + Math.max(inside, idle ? 1 : 0);
  };

  const answer = (asker: Asker): string => {
    if (asker === 'a host of another pool') {
      return 'host-unreported';
    }
    if (asker === 'a host on an old release') {
      return 'host-outdated';
    }
    if (asker === 'for another image') {
      return 'image-unreported';
    }

    const inSandbox = asker !== 'a host';
    const entersNothing =
      asker === 'into a busy sandbox' ||
      (asker === 'into the idle sandbox' && !idle);

    if (entersNothing) {
      return 'full';
    }
    if (deleted) {
      return 'gone';
    }

    const runner = {
      id: `runner_${count + 1}`,
      inSandbox,
      works: false,
      until: now + TIME_TO_CLAIM,
    };

    if (slotsOf([...runners, runner]) > most) {
      return 'full';
    }

    count += 1;
    runners = [...runners, runner];

    return 'started';
  };

  return steps.map((step) => {
    if (isAsking(step)) {
      const told = ASKING[step].map(answer);

      return { told, runners: runners.map((each) => each.id) };
    }

    const [first] = runners;
    const waits = runners.find(
      (each) => !each.inSandbox && !each.works && each.until > now,
    );

    switch (step) {
      case 'the first runner leaves':
        runners = runners.filter((each) => each !== first);
        break;
      case 'the first runner that waits outside a sandbox takes a run':
        runners = runners.map((each) =>
          each === waits ? { ...each, works: true, until: Infinity } : each,
        );
        break;
      case 'a minute passes':
        now += MINUTE;
        break;
      case 'the pool is deleted':
        deleted = true;
        break;
    }

    return { told: [], runners: runners.map((each) => each.id) };
  });
};

// ---- Spotlight itself ----

const START = Date.UTC(2026, 11, 20);

const WORKSPACE = WorkspaceId.of('ws_1');

const IMAGE = 'ghcr.io/acme/runner:main';

const SERVED = ['sandbox_1', 'sandbox_2'];

const poolOf = (source: Source, deleted: boolean) => {
  const pool = aPullPool({ maxRuns: SOURCES[source] ?? undefined });

  return deleted ? pool.delete(changeActorIn()) : pool;
};

const trustOf = (deleted: boolean) =>
  deleted ? aTrust().delete(changeActorIn()) : aTrust();

// One transaction, as the database keeps it: others see what it added once it is over, and wait for the pool it read.
interface Transaction {
  readonly added: Runner[];
  release: () => void;
}

const walked = async ({
  source,
  idle,
  steps,
}: History): Promise<readonly Seen[]> => {
  const at = new Date(START);
  const stored = new Map<string, Runner>();
  const transactions = new AsyncLocalStorage<Transaction>();
  const busy = aSandbox({
    id: 'sandbox_2',
    key: 'task-task_2',
    workspaceId: WORKSPACE,
    hostId: HOST_ID,
    at,
  });
  const sandboxes = new Map<string, Sandbox>([
    ['sandbox_2', busy],
    ...(idle
      ? [
          [
            'sandbox_1',
            aSandbox({
              workspaceId: WORKSPACE,
              hostId: HOST_ID,
              at,
            }).releaseRun(RunId.of('run_1'), at),
          ] as const,
        ]
      : []),
  ]);
  let asker: Asker = 'a host';
  let deleted = false;
  let now = at;
  let lock = Promise.resolve();

  const through = source === 'a trust' ? aTrust() : aPullPool();
  // It said a moment ago that it is there.
  const host = () =>
    aHost({
      through:
        asker === 'a host of another pool'
          ? aPullPool({ id: PoolId.of('pool_2') })
          : through,
      release: asker === 'a host on an old release' ? 'v0.0.9' : undefined,
      sandboxes: SERVED,
      at: now,
    });
  const add = async (runner: Runner): Promise<void> => {
    const transaction = transactions.getStore();

    if (transaction) {
      transaction.added.push(runner);
    } else {
      stored.set(runner.id.value, runner);
    }
  };
  const transaction = partial<TransactionPort>({
    inTransaction: async (work) => {
      const own: Transaction = { added: [], release: () => {} };

      try {
        const result = await transactions.run(own, work);

        for (const runner of own.added) {
          stored.set(runner.id.value, runner);
        }

        return result;
      } finally {
        own.release();
      }
    },
  });
  let ids = 0;
  const runners = new Runners(
    partial<RunnerPoolRepository>({
      findForStart: async () => {
        const before = lock;
        const own = transactions.getStore();

        if (own) {
          lock = new Promise((resolve) => {
            own.release = resolve;
          });
        }
        await before;

        return poolOf(source, deleted);
      },
    }),
    partial<RunnerTrustRepository>({ find: async () => trustOf(deleted) }),
    partial<RunnerHostRepository>({ find: async () => host() }),
    partial<RunnerRepository>({
      add,
      save: async (runner) => {
        if (runner.isDiscarded || runner.hasEnded) {
          stored.delete(runner.id.value);
        } else {
          stored.set(runner.id.value, runner);
        }
      },
      find: async (id) => stored.get(id.value) ?? null,
      aliveIn: async (_pool, time) =>
        [...stored.values(), ...(transactions.getStore()?.added ?? [])].filter(
          (each) => each.isAlive(time),
        ),
    }),
    partial<SandboxRepository>({
      find: async (id) => sandboxes.get(id.value) ?? null,
    }),
    partial<SandboxPlacementsPort>({
      idleInPool: async () => (idle ? [SandboxId.of('sandbox_1')] : []),
    }),
    partial<EgressRepository>({}),
    partial<ProvisionCallsPort>({}),
    partial<ProvisionSecretsPort>({}),
    { insecureAllowed: false, platformEgress: null, platformPool: null },
    {
      issue: () => ({ token: 'one-run-token', hash: 'c'.repeat(64) }),
      hash: () => 'c'.repeat(64),
    },
    { generate: () => `asked_${++ids}` },
    transaction,
    partial<LoggerPort>({ warn: () => {} }),
    new FullPools(),
    new UnreadyImages(),
    { now: () => now, sleep: async () => {} },
  );
  // Those that start are counted. What the others were to be called does not matter.
  const names = new Map<string, string>();
  const nameOf = (id: string): string => {
    const name = names.get(id) ?? `runner_${names.size + 1}`;

    names.set(id, name);

    return name;
  };
  const ask = async (each: Asker): Promise<string> => {
    asker = each;
    const { outcome } = await runners.start(
      source === 'a trust'
        ? { kind: 'trust', id: TRUST_ID.value }
        : { kind: 'pool', id: POOL_ID.value },
      HOST_ID.value,
      each === 'for another image' ? 'ghcr.io/acme/elsewhere:1' : IMAGE,
      now,
      new Date(now.getTime() + TIME_TO_CLAIM),
      each === 'into the idle sandbox'
        ? 'sandbox_1'
        : each === 'into a busy sandbox'
          ? 'sandbox_2'
          : null,
    );

    return outcome;
  };
  const all: Seen[] = [];

  for (const step of steps) {
    let told: readonly string[] = [];
    const kept = [...stored.values()];

    if (isAsking(step)) {
      told = await Promise.all(ASKING[step].map(ask));
    } else if (step === 'the first runner leaves') {
      if (kept.length > 0) {
        await runners.release(kept[0].id, now);
      }
    } else if (
      step === 'the first runner that waits outside a sandbox takes a run'
    ) {
      const waits = kept.find((each) => each.isOpenClaimAt(now));

      if (waits) {
        await runners.claim(waits.id, { kind: 'run', id: 'run_9' }, now);
      }
    } else if (step === 'a minute passes') {
      now = new Date(now.getTime() + MINUTE);
    } else {
      deleted = true;
    }

    all.push({ told, runners: [...stored.keys()].map(nameOf) });
  }

  return all;
};

oracleProperty({
  id: 'runner-starts',
  law: {
    statement:
      'A host that asks for a runner gets one, or is told why not, and only a runner that starts is kept. It is told first that it does not report through that pool or trust, then that its release is too old, then that it does not serve the image, then that the sandbox it asks into has no place, and then that the pool or trust is gone. The pool never has more runners alive and idle sandboxes together than it may run at once, also when two ask at the same moment: then the first to ask gets the last slot. A runner that enters an idle sandbox takes the slot of that sandbox, and it enters only one with no run in it. A runner that did not take work within its time holds no slot. A trust has no limit.',
    authority:
      "runners.service.spec.ts: 'starts none past maxRuns', 'starts one into a ready sandbox of the host with no run in it, as that sandbox holds its slot', 'starts none into an idle sandbox past maxRuns, counting the runners already alive in the pool', 'starts none into a sandbox that is busy, still starting or on another host', 'starts none for a host that reports through another pool or trust', 'starts none for a host on a release older than the host minimum, and says both releases', 'starts none for an image the host did not report serving', 'starts none for a pool that is gone, or that provisions instead' and 'starts one however many are already alive, since a trust sets no maxRuns'.",
    limits:
      'One pool or trust, for hosts that pull, and three steps. The idle sandbox stays idle, and a runner in it takes no run. Transactions are in memory: they wait for the pool that another one read, in the order in which they asked, as the database does with its row lock. Which refusal comes first, where a sandbox has no place and the pool is gone, is what Spotlight does today. Runners that Spotlight provisions are a law of their own.',
  },
  owns: [
    'src/contexts/runners/application/services/runners.service.ts#Runners.start',
    'src/contexts/runners/application/services/runners.service.ts#Runners.beganThroughPool',
    'src/contexts/runners/application/services/runners.service.ts#Runners.beganThroughTrust',
    'src/contexts/runners/application/services/runners.service.ts#Runners.takesRun',
    'src/contexts/runners/application/services/pool-occupancy.ts#occupancyOf',
  ],
  histories: HISTORIES,
  label: ({ source, idle, steps }: History) =>
    [`${source}${idle ? ' and an idle sandbox' : ''}`, ...steps].join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('seen', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'seen',
      'who gets a runner, and which are kept',
      seen(observations, 'seen'),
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
      name: 'two that ask at once both get the last slot',
      law: 'who gets a runner, and which are kept',
      history: { enumerated: 'a pool of 1 run; two ask at once' },
      corrupt: saying('seen', [
        { told: ['started', 'started'], runners: ['runner_1', 'runner_2'] },
      ]),
    },
    {
      name: 'a runner is kept that was refused',
      law: 'who gets a runner, and which are kept',
      history: {
        enumerated:
          'a pool of 1 run; one asks for an image that its host does not serve',
      },
      corrupt: saying('seen', [
        { told: ['image-unreported'], runners: ['runner_1'] },
      ]),
    },
  ],
});
