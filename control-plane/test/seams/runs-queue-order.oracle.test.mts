// Which queued run a runner starts next, however often runs go back on the queue.
//
//   a, b and c wait; a starts, its runner is lost       // → a starts again, before b
//   a starts, its hooks do not answer                   // → b starts, and a after it, before c
//   a starts, it fails and a person starts it over      // → b, c, and only then the new run
import type { ExclusiveClaimLocksPort } from '@runs/application/ports/exclusive-claim-locks.port';
import type { RunTraceLinksPort } from '@runs/application/ports/run-trace-links.port';
import type { RunWaitsPort } from '@runs/application/ports/run-waits.port';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { RunClaims } from '@runs/application/services/run-claims.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  leaseEndOf,
  orderedFor,
  OWN_POOL,
} from '@runs/domain/aggregates/run.fake-spec';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

// What becomes of the run that a runner started.
const HAPPENS = [
  'it completes',
  'its runner is lost',
  'it times out',
  'its model account meets a limit',
  'its repository cannot be fetched',
  'its hooks do not answer',
  'its runner gives it back',
  'it asks, and is answered',
  'it fails, and a person starts it over',
] as const;

type Happens = (typeof HAPPENS)[number];

// How long the next runner waits before it asks for a run. The limit of the model account resets after half an hour.
const LATER = { 'at once': SECOND, soon: 10 * SECOND, late: 60 * MINUTE };

type Later = keyof typeof LATER;

interface Step {
  readonly happens: Happens;
  readonly later: Later;
}

// The runs a, b and c, in the order somebody asked for them.
const QUEUES = {
  'all alike': { ahead: null, apart: null },
  'c is nearer the end of its line': { ahead: 'c', apart: null },
  'a uses another model account': { ahead: null, apart: 'a' },
} as const;

type Queue = keyof typeof QUEUES;

interface History {
  readonly queue: Queue;
  readonly steps: readonly Step[];
}

const named = <Name extends string>(record: Record<Name, unknown>): Name[] =>
  Object.keys(record).filter((each): each is Name => each in record);

const stepsOf = (later: readonly Later[]): readonly Step[] =>
  HAPPENS.flatMap((happens) => later.map((each) => ({ happens, later: each })));

const STEPS: readonly (readonly Step[])[] = [
  ...sequences(stepsOf(named(LATER)), 2),
  ...sequences(stepsOf(['at once']), 4).filter((steps) => steps.length > 2),
];

const HISTORIES: readonly History[] = named(QUEUES).flatMap((queue) =>
  (queue === 'all alike'
    ? STEPS
    : STEPS.filter((steps) => steps.length < 4)
  ).map((steps) => ({ queue, steps })),
);

const RESET = 30 * MINUTE;

// ---- The rules ----

interface Waiting {
  readonly name: string;
  // The first run that its work was asked for with.
  readonly first: string;
  readonly ahead: boolean;
  readonly account: string;
  readonly asked: number;
  readonly from: number;
  readonly lost: number;
  readonly unfetched: number;
  readonly unanswered: number;
}

const accountOf = (queue: Queue, name: string): string =>
  name === QUEUES[queue].apart ? 'codex' : 'claude-code';

const isAhead = (queue: Queue, name: string): boolean =>
  name === QUEUES[queue].ahead;

const NAMES = 'abcdefg';

const expectedOf = ({ queue, steps }: History): readonly (string | null)[] => {
  const started: (string | null)[] = [];
  const resets = new Map<string, number>();
  let now = 0;
  let count = 0;
  const asking = (asked: number, again: string | null = null): Waiting => {
    const name = NAMES[count++];
    const first = again ?? name;

    return {
      name,
      first,
      ahead: isAhead(queue, first),
      account: accountOf(queue, first),
      asked,
      from: 0,
      lost: 0,
      unfetched: 0,
      unanswered: 0,
    };
  };
  let waiting = [asking(-3), asking(-2), asking(-1)];

  const taken = (): Waiting | null => {
    const ready = waiting.filter(
      (each) => each.from <= now && (resets.get(each.account) ?? 0) <= now,
    );
    // Nobody who asked later goes first, except one nearer the end of its line.
    const next = ready.find(
      (one) =>
        !ready.some((other) =>
          one.ahead === other.ahead ? other.asked < one.asked : other.ahead,
        ),
    );

    waiting = waiting.filter((each) => each !== next);
    started.push(next?.name ?? null);

    return next ?? null;
  };

  for (const { happens, later } of steps) {
    const run = taken();

    if (run) {
      const answered = { ...run, unanswered: 0 };

      switch (happens) {
        case 'it completes':
          break;
        case 'its runner is lost':
        case 'it times out':
          // The third time ends it.
          if (run.lost < 2) {
            waiting.push({ ...answered, lost: run.lost + 1 });
          }
          break;
        case 'its model account meets a limit':
          resets.set(run.account, now + RESET);
          waiting.push(answered);
          break;
        case 'its repository cannot be fetched':
          // The fourth time ends it.
          if (run.unfetched < 3) {
            waiting.push({
              ...answered,
              unfetched: run.unfetched + 1,
              from: now + 30 * SECOND * 2 ** run.unfetched,
            });
          }
          break;
        case 'its hooks do not answer':
          waiting.push({
            ...run,
            unanswered: run.unanswered + 1,
            from: now + 5 * SECOND * 2 ** run.unanswered,
          });
          break;
        case 'its runner gives it back':
          waiting.push(run);
          break;
        case 'it asks, and is answered':
          waiting.push(answered);
          break;
        case 'it fails, and a person starts it over':
          waiting.push(asking(now, run.first));
          break;
      }
    }

    now += LATER[later];
  }

  now += LATER.late;
  while (taken()) {
    // Each run that is left completes.
  }

  return started;
};

// ---- The queue itself ----

const START = Date.UTC(2026, 11, 20);

const dated = (ms: number): Date => new Date(START + ms);

const RUNNER = RunnerId.of('runner_1');

const WORKSPACE = WorkspaceId.of('ws_1');

const NO_REPORT = HandoverReport.of({});

const exiting = (why: {
  readonly failed: boolean;
  readonly setupFailed?: boolean;
  readonly unfetched?: boolean;
  readonly usageLimited?: boolean;
}): RunOutcome =>
  RunOutcome.of({ exitCode: ExitCode.of(why.failed ? 1 : 0), ...why });

const queuedRun = (
  queue: Queue,
  name: string,
  like: string,
  asked: Date,
): Run =>
  Run.enqueue({
    id: RunId.of(name),
    workspaceId: WORKSPACE,
    harness: HarnessId.of(accountOf(queue, like)),
    ...orderedFor.holdingTurn(`task_${like}`),
    priority: RunPriority.of(isAhead(queue, like) ? 1 : 0),
    now: asked,
    spec: RunSpec.of({
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    }),
  });

const after = (happens: Happens, run: Run, now: Date): Run => {
  switch (happens) {
    case 'it completes':
      return run.complete(RUNNER, exiting({ failed: false }), NO_REPORT, now);
    case 'its runner is lost':
      return run.expireLease(leaseEndOf(run));
    case 'it times out':
      return run.timedOut(RUNNER, now);
    case 'its model account meets a limit':
      return run.complete(
        RUNNER,
        exiting({ failed: true, usageLimited: true }),
        NO_REPORT,
        now,
      );
    case 'its repository cannot be fetched':
      return run.complete(
        RUNNER,
        exiting({ failed: true, setupFailed: true, unfetched: true }),
        NO_REPORT,
        now,
      );
    case 'its hooks do not answer':
      return run.requeue(RUNNER, now, 'no answer');
    case 'its runner gives it back':
      return run.unclaimedBy(RUNNER, now);
    case 'it asks, and is answered':
      return run
        .reportTurn(RUNNER, exiting({ failed: false }), NO_REPORT, now)
        .resumed(run.attempt, 'answered', [], now);
    case 'it fails, and a person starts it over':
      return run.complete(RUNNER, exiting({ failed: true }), NO_REPORT, now);
  }
};

const startedIn = async ({
  queue,
  steps,
}: History): Promise<readonly (string | null)[]> => {
  const stored = new Map<string, Run>();
  const likes = new Map<string, string>();
  const resets = new Map<string, number>();
  const started: (string | null)[] = [];
  let now = 0;
  const keep = (run: Run): void => {
    run.pullEvents();
    stored.set(run.id.value, run);
  };
  const ask = (asked: number, like: string | null): void => {
    const name = NAMES[stored.size];

    likes.set(name, like ?? name);
    keep(queuedRun(queue, name, like ?? name, dated(asked)));
  };
  const claims = new RunClaims(
    partial<RunRepository>({
      // The newest first, so that only the claim puts them in order. It leaves out the runs whose model account is held, as the database does.
      claimCandidates: async (_by, at) => ({
        waiting: [...stored.values()]
          .reverse()
          .filter(
            (each) =>
              each.state === 'queued' &&
              dated(resets.get(each.harness.value) ?? 0) <= at,
          ),
        leasedRequesters: [],
      }),
      leasedAmong: async () => [],
      save: async (run) => {
        keep(run);
      },
    }),
    partial<TelemetryPort>({ measure: () => {} }),
    partial<RunTraceLinksPort>({ linkActiveSpanTo: async () => {} }),
    partial<ExclusiveClaimLocksPort>({
      claimingFor: async (_requester, work) => work(),
    }),
    partial<WorkingCopyArchiveRepository>({}),
    partial<RunWaitsPort>({ clear: async () => {} }),
    partial<HarnessHolds>({ letsThrough: async () => true }),
    partial<LoggerPort>({}),
    partial<HeldHarnessKeys>({ of: async () => [] }),
  );
  const next = async (): Promise<Run | null> => {
    const run = await claims.next(
      {
        runner: RUNNER,
        workspaceId: WORKSPACE,
        harnesses: [HarnessId.of('claude-code'), HarnessId.of('codex')],
        offer: RunnerOffer.none(),
        claims: 'any',
        source: OWN_POOL,
      },
      dated(now),
    );

    started.push(run?.id.value ?? null);

    return run;
  };

  ask(-3, null);
  ask(-2, null);
  ask(-1, null);

  for (const { happens, later } of steps) {
    const run = await next();

    if (run) {
      keep(after(happens, run, dated(now)));

      if (happens === 'its model account meets a limit') {
        resets.set(run.harness.value, now + RESET);
      }
      if (happens === 'it fails, and a person starts it over') {
        ask(now, likes.get(run.id.value) ?? null);
      }
    }

    now += LATER[later];
  }

  now += LATER.late;
  for (let run = await next(); run; run = await next()) {
    keep(after('it completes', run, dated(now)));
  }

  return started;
};

oracleProperty({
  id: 'runs-queue-order',
  law: {
    statement:
      'A runner that asks for a run gets the one somebody asked for first, of those that may start now. A run keeps its place when its runner is lost or gives it back, when it times out, when its model account meets a limit, when its repository cannot be fetched, when its hooks do not answer and when a person answers it. Only three things let a later run start first: it is nearer the end of its line, the earlier one waits to try again, or the model account of the earlier one is held. A run that a person starts over is a new one, and goes behind those that wait.',
    authority:
      "claim-order.spec.ts: 'hands out the station nearest the end of the line first', 'among equals, hands out the one ordered first', 'keeps the place of a run that went back on the queue' and 'hands out another waiting run while one requeued waits out its back-off'. run-queue.sql.ts: 'A run waits while its workspace\\'s model account for its harness is held at a usage limit'.",
    limits:
      'Three runs, one runner at a time, of one pool that takes all of them. The runner names no sandbox, so no run waits for a warm one or for the sandbox of its key. No run is reserved for a runner that Spotlight provisioned, and no two are of one task at the same time. The queue is in memory and fits one page; database tests cover the order of the pages. The hold of a model account is a time here: which run is let through at its end is a law of its own.',
  },
  owns: [
    'src/contexts/runs/application/services/run-claims.service.ts#RunClaims.next',
    'src/contexts/runs/domain/services/claim-order.ts#ClaimOrder.inOrder',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.backOnTheQueue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.unclaimedBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requeue',
  ],
  histories: HISTORIES,
  label: ({ queue, steps }: History) =>
    [
      queue,
      ...steps.map(({ happens, later }) => `${happens}, next ${later}`),
    ].join('; '),
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('started', await startedIn(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'started',
      'which run starts next, each time a runner asks',
      seen(observations, 'started'),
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
      name: 'a run whose runner was lost goes behind the others',
      law: 'which run starts next, each time a runner asks',
      history: { enumerated: 'all alike; its runner is lost, next at once' },
      corrupt: saying('started', ['a', 'b', 'c', 'a', null]),
    },
    {
      name: 'a run started over keeps the place of the one that failed',
      law: 'which run starts next, each time a runner asks',
      history: {
        enumerated:
          'all alike; it fails, and a person starts it over, next at once',
      },
      corrupt: saying('started', ['a', 'd', 'b', 'c', null]),
    },
  ],
});
