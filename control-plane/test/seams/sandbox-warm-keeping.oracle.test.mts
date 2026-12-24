// Which warm sandboxes Spotlight keeps for a line that wants some, whatever happens to them.
//
//   the line wants two                              // → two, asked of any host
//   a host starts one; a run takes it               // → a new one is asked for at once
//   a host starts one; its host loses it            // → one, and no new one of that setup for 15 minutes
//   the setup changes                               // → the old ones go, two new ones are asked for at once
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { WarmSandboxes } from '@runners/application/services/warm-sandboxes.service';
import {
  aHost,
  HOST_ID,
} from '@runners/domain/aggregates/runner-pool.fake-spec';
import type { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  DRAIN_POLICY,
  sandboxTokens,
  storedSandboxes,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import { WarmSandboxKeeping } from '@runs/application/services/warm-sandbox-keeping.service';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import {
  checkoutOf,
  warmLineOf,
} from '@runs/domain/value-objects/warm-line.fake-spec';
import { RunnersWarmSandboxKeeping } from '@runs/infrastructure/acl/runners-warm-sandboxes.adapter';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const STEPS = [
  'a host starts one',
  'a run takes one',
  'its host loses one',
  'the line wants one more',
  'the line wants one fewer',
  'the setup changes, or changes back',
  '15 minutes pass',
  'a day passes',
] as const;

type Step = (typeof STEPS)[number];

type History = readonly Step[];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const PASSES: Partial<Record<Step, number>> = {
  '15 minutes pass': 15 * MINUTE,
  'a day passes': DAY,
};

type Setup = 'npm ci' | 'pnpm install';

const other = (setup: Setup): Setup =>
  setup === 'npm ci' ? 'pnpm install' : 'npm ci';

interface Kept {
  readonly setup: Setup;
  readonly on: 'any host' | 'its host';
}

interface Outcome {
  readonly kept: readonly Kept[];
  // Sandboxes that their host stops now.
  readonly stopping: number;
}

interface Warm {
  readonly setup: Setup;
  readonly asked: number;
  readonly order: number;
  started: number | null;
}

const expectedOf = (history: History): readonly Outcome[] => {
  let warm: Warm[] = [];
  let setup: Setup = 'npm ci';
  let wanted = 2;
  let now = 0;
  let asked = 0;
  let stopping = 0;
  const lost = new Map<Setup, number>();

  const since = (each: Warm): number => each.started ?? each.asked;
  const oldest = (all: readonly Warm[]): Warm[] =>
    [...all].sort((a, b) => since(a) - since(b) || a.order - b.order);
  const started = (): Warm | undefined =>
    firstOf(oldest(warm.filter((each) => each.started !== null)));
  const goes = (gone: Warm): void => {
    warm = warm.filter((each) => each !== gone);
  };
  const stops = (gone: Warm): void => {
    stopping += gone.started === null ? 0 : 1;
    goes(gone);
  };
  const keeps = (): void => {
    for (const each of warm.filter((one) => now - since(one) >= DAY)) {
      if (each.started === null) {
        lost.set(each.setup, now);
      }
      stops(each);
    }

    warm.filter((each) => each.setup !== setup).forEach(stops);

    const inOrder = oldest(warm);
    [
      ...inOrder.filter((each) => each.started !== null),
      ...inOrder.filter((each) => each.started === null),
    ]
      .slice(wanted)
      .forEach(stops);

    const waits = now - (lost.get(setup) ?? -Infinity) <= 15 * MINUTE;

    while (!waits && warm.length < wanted) {
      warm.push({ setup, asked: now, order: ++asked, started: null });
    }
  };
  const happens = (step: Step): void => {
    const first = started();

    switch (step) {
      case 'a host starts one': {
        const next = firstOf(
          oldest(warm.filter((each) => each.started === null)),
        );
        if (next) {
          next.started = now;
        }
        break;
      }
      case 'a run takes one':
        if (first) {
          goes(first);
        }
        break;
      case 'its host loses one':
        if (first) {
          goes(first);
          lost.set(first.setup, now);
        }
        break;
      case 'the line wants one more':
        wanted += 1;
        break;
      case 'the line wants one fewer':
        wanted = Math.max(0, wanted - 1);
        break;
      case 'the setup changes, or changes back':
        setup = other(setup);
        break;
      case '15 minutes pass':
      case 'a day passes':
        break;
    }
  };

  keeps();

  return history.map((step): Outcome => {
    now += PASSES[step] ?? MINUTE;
    happens(step);
    keeps();

    return {
      kept: oldest(warm).map((each) => ({
        setup: each.setup,
        on: each.started === null ? 'any host' : 'its host',
      })),
      stopping,
    };
  });
};

const HISTORIES: readonly History[] = sequences(STEPS, 3).flatMap((history) => [
  ...(history.length > 0 ? [history] : []),
  ...(history.length === 3 ? [['a host starts one' as const, ...history]] : []),
]);

const START = Date.UTC(2026, 11, 24);

const walked = async (history: History): Promise<readonly Outcome[]> => {
  const { stored, sandboxes, placements } = storedSandboxes();
  const oldestFirst = (all: readonly Sandbox[]): Sandbox[] =>
    [...all].sort(
      (a, b) =>
        a.startedAt.getTime() - b.startedAt.getTime() ||
        (a.id.value < b.id.value ? -1 : 1),
    );
  const warm = (): Sandbox[] =>
    oldestFirst([...stored.values()].filter((each) => each.isWarm));
  let now = new Date(START);
  let setup: Setup = 'npm ci';
  let wanted = 2;
  let ids = 0;
  let runs = 0;

  // The database lists them in this order too.
  sandboxes.openWarm.mockImplementation(async () => warm());

  const clock = { now: () => now, sleep: async () => {} };
  const failures: unknown[] = [];
  const logger = partial<LoggerPort>({
    info: () => {},
    error: (fields) => {
      failures.push(fields);
    },
  });
  // Its host is online, and reports every sandbox that it did not lose.
  const service = new Sandboxes(
    sandboxes,
    partial<RunnerHostRepository>({
      find: async () => aHost({ at: now, sandboxes: [...stored.keys()] }),
    }),
    placements,
    DRAIN_POLICY,
    { generate: () => 'sandbox_other' },
    sandboxTokens(),
    clock,
    logger,
    { of: async () => null },
  );
  const lineNow = () =>
    warmLineOf({ warm: wanted, checkouts: [checkoutOf('widgets', setup)] });
  const keeping = new WarmSandboxKeeping(
    {
      keepingWarmSandboxes: async () => [lineNow()],
      at: async () => null,
    },
    new RunnersWarmSandboxKeeping(
      new WarmSandboxes(
        sandboxes,
        { generate: () => `sandbox_${String(++ids).padStart(3, '0')}` },
        logger,
      ),
    ),
    clock,
    logger,
  );
  const keeps = async (): Promise<void> => {
    await service.drainIdle(now);
    await keeping.keep();
  };

  const doing: Partial<Record<Step, () => Promise<unknown> | void>> = {
    'a host starts one': async () => {
      const next = warm().find((each) => !each.isPlaced);
      return (
        next &&
        service.startWarm(
          next.id.value,
          HOST_ID.value,
          RunnerOffer.of(['linux']),
          now,
        )
      );
    },
    'a run takes one': async () => {
      const first = warm().find((each) => each.isPlaced);
      return (
        first &&
        service.adoptForRun(
          first.id.value,
          {
            workspaceId: 'ws_1',
            key: `work/task-task_${++runs}`,
            line: 'line_1',
            lineFingerprint: WarmFingerprint.ofSetup(lineNow()).value,
            hostId: HOST_ID.value,
            runId: `run_${runs}`,
          },
          now,
        )
      );
    },
    'its host loses one': async () => {
      const first = warm().find((each) => each.isPlaced);
      return first && service.droppedBy(HOST_ID, first.id, now);
    },
    'the line wants one more': () => {
      wanted += 1;
    },
    'the line wants one fewer': () => {
      wanted = Math.max(0, wanted - 1);
    },
    'the setup changes, or changes back': () => {
      setup = other(setup);
    },
  };

  await keeps();

  const all: Outcome[] = [];

  for (const step of history) {
    now = new Date(now.getTime() + (PASSES[step] ?? MINUTE));
    await doing[step]?.();
    await keeps();

    all.push({
      kept: warm().map((each) => ({
        setup:
          each.warm?.checkouts[0]?.setup === 'npm ci'
            ? 'npm ci'
            : 'pnpm install',
        on: each.isPlaced ? 'its host' : 'any host',
      })),
      stopping: [...stored.values()].filter(
        (each) => each.current === 'draining',
      ).length,
    });
  }

  if (failures.length > 0) {
    throw new Error(`Spotlight logged ${failures.length} failures`);
  }

  return all;
};

oracleProperty({
  id: 'sandbox-warm-keeping',
  law: {
    statement:
      'Spotlight keeps as many warm sandboxes as a line wants, all with its setup of now. One that a run takes, that has been on its host for a day or that has another setup is replaced at once. A host stops one that is no longer wanted, and one that no host started yet just goes. When there are too many, those that no host started go first, then the youngest. After one is lost before a run took it, Spotlight asks for no new one with the same setup for that line until more than 15 minutes passed, but still ends those that are no longer wanted. A new setup does not wait. The old one waits again if the line changes back too soon.',
    authority:
      "warm-sandbox-demand.spec.ts: 'requests the warm sandboxes a line is missing, with the line’s current fingerprint', 'retires the extra warm sandboxes, keeping the oldest', 'retires the extra warm sandboxes no host started before the ones a host started', 'replaces a warm sandbox whose line changed its repositories, setups, image or placement' and 'requests none for a line that lost a warm sandbox of its setup unadopted within the back-off' and 'requests the warm sandboxes of a new setup at once after a loss of the setup before it, and waits again when the line changes back'. sandbox.aggregate.spec.ts: 'is lost, still warm, when it never reached a host before the warm age' and 'counts as lost while warm when its host drops it before a run adopts it'. .env.example: 'Spotlight then drains it and starts a fresh one.'",
    limits:
      'One line that starts with two, and one host that stays online and has room. At most three steps, or three after a host started one, a minute or more apart, each followed by the clean-up and by one round of keeping. No two steps happen at once: warm-sandbox-races.e2e-spec.ts has those. One that no host started for a day counts as lost, so its line gets none for 15 minutes too. That is what the code does. The queries are those of the fakes.',
  },
  owns: [
    'src/contexts/runs/domain/services/warm-sandbox-demand.ts#WarmSandboxDemands.of',
    'src/contexts/runs/application/services/warm-sandbox-keeping.service.ts#WarmSandboxKeeping.keep',
    'src/contexts/runners/application/services/warm-sandboxes.service.ts#WarmSandboxes.kept',
    'src/contexts/runners/application/services/warm-sandboxes.service.ts#WarmSandboxes.lostSince',
    'src/contexts/runners/application/services/warm-sandboxes.service.ts#WarmSandboxes.request',
    'src/contexts/runners/application/services/warm-sandboxes.service.ts#WarmSandboxes.retire',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.lostWhileWarm',
    'src/contexts/runners/domain/aggregates/sandbox.aggregate.ts#Sandbox.keptForRuns',
  ],
  histories: HISTORIES,
  label: (history) => history.join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('steps', await walked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'the warm sandboxes after each step',
      seen(observations, 'steps'),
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
      name: 'it keeps none',
      law: 'the warm sandboxes after each step',
      history: { enumerated: 0 },
      corrupt: saying('steps', [{ kept: [], stopping: 0 }]),
    },
  ],
});
