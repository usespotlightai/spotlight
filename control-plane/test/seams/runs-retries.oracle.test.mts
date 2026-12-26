// How often a run of a task tries again, and why it ends in the end. Each cause has a budget of its own.
//
//   lost, usage limited, lost, usage limited, lost  // → failed: the third runner lost
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const RUNNER = RunnerId.of('runner_1');
const NO_REPORT = HandoverReport.of({});
const failing = (why: {
  readonly setupFailed?: boolean;
  readonly unfetched?: boolean;
  readonly usageLimited?: boolean;
  readonly credentialRejected?: boolean;
  readonly secretsNotAllowed?: boolean;
}): RunOutcome =>
  RunOutcome.of({ exitCode: ExitCode.of(1), failed: true, ...why });

// What stops each attempt after a runner claimed it.
const STOPS = [
  'runner lost',
  'timed out',
  'usage limited',
  'credential rejected',
  'secrets not allowed',
  'limited on a retry by a person',
  'unfetched',
  'hooks unanswered',
  'unclaimed',
] as const;

type Stop = (typeof STOPS)[number];

const stoppedBy = (run: Run, stop: Stop, now: Date): Run => {
  switch (stop) {
    case 'runner lost':
      return run.expireLease(leaseEndOf(run));
    case 'timed out':
      return run.timedOut(RUNNER, now);
    case 'usage limited':
      return run.complete(
        RUNNER,
        failing({ usageLimited: true }),
        NO_REPORT,
        now,
      );
    case 'credential rejected':
      return run.reportTurn(
        RUNNER,
        failing({ credentialRejected: true }),
        NO_REPORT,
        now,
      );
    case 'secrets not allowed':
      return run.reportTurn(
        RUNNER,
        failing({ secretsNotAllowed: true }),
        NO_REPORT,
        now,
      );
    case 'limited on a retry by a person':
      return run.complete(
        RUNNER,
        failing({ usageLimited: true }),
        NO_REPORT,
        now,
        true,
      );
    case 'unfetched':
      return run.complete(
        RUNNER,
        failing({ setupFailed: true, unfetched: true }),
        NO_REPORT,
        now,
      );
    case 'hooks unanswered':
      return run.requeue(RUNNER, now, 'no answer');
    case 'unclaimed':
      return run.unclaimedBy(RUNNER, now);
  }
};

// The budget each stop spends: how many of them end the run, and with which failure.
const BUDGETS = {
  'runner lost': { of: 'losses', most: 3, failure: 'runner-lost' },
  'timed out': { of: 'losses', most: 3, failure: 'timed-out' },
  'usage limited': { of: 'holds', most: 6, failure: 'usage-limited' },
  'credential rejected': {
    of: 'holds',
    most: 6,
    failure: 'credential-rejected',
  },
  'secrets not allowed': {
    of: 'holds',
    most: 6,
    failure: 'secrets-not-allowed',
  },
  unfetched: { of: 'fetches', most: 4, failure: 'unfetched' },
  'hooks unanswered': {
    of: 'hooks',
    most: 6,
    failure: 'start-gate-unanswered',
  },
} as const satisfies Partial<Record<Stop, unknown>>;

// Seconds a run waits before it is claimed again: twice as long each time, up to two minutes.
const waitAfter = (stop: Stop, count: number): number =>
  stop === 'unfetched'
    ? Math.min(30 * 2 ** (count - 1), 120)
    : stop === 'hooks unanswered'
      ? Math.min(5 * 2 ** (count - 1), 120)
      : 0;

// Short ones of every kind, and long ones of any two, to spend every budget.
const HISTORIES: readonly (readonly Stop[])[] = [
  ...sequences(STOPS, 4),
  ...STOPS.flatMap((one, index) =>
    STOPS.slice(index + 1).flatMap((other) =>
      sequences([one, other], 8).filter((stops) => stops.length === 8),
    ),
  ),
];

oracleProperty({
  id: 'runs-retries',
  law: {
    statement:
      'A run of a task goes back on the queue after each stop outside its work, until one cause spent its budget: three runners lost or time-outs together, six holds of its model account or times that the operator allowed it its secrets no more, four fetches that failed. Six starts in a row whose hooks nobody answered end it too. No cause spends the budget of another, and giving a run back or a retry a person let through costs nothing. It waits twice as long after each failed fetch and unanswered hook, at most two minutes. It ends with the failure that spent the budget and how many there were.',
    authority:
      "run-failure.vo.ts: 'A run that waits out usage limits runs six times at most', and 'tried four times over about three and a half minutes'. run.usage-limited.spec.ts and run.unfetched.spec.ts: 'keeps its whole budget for runners lost later', 'goes back on the queue at no cost, however often a retry lets it through', and 'waits twice as long each time, then fails with the attempts it made'. run.aggregate.spec.ts: 'goes back on the queue when its host times it out, as for an expired lease, and is exhausted as timed out', 'ends failed, saying its hooks could not be called, the sixth time it is requeued', 'waits twice as long each time it is requeued', 'starts counting afresh on a later attempt', and 'goes back on the queue as it was, counting neither an attempt nor a requeue'.",
    limits:
      'A run of a task that nobody stops, that asked nobody and never paused. Not provisioning failures.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.complete',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.reportTurn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.afterTheHold',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.fetchedAgainAt',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.lostTo',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.expiredLeases',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requeue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.unclaimedBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.backOnTheQueue',
    'src/contexts/runs/domain/value-objects/requeue-count.vo.ts#RequeueCount.requeuedAt',
  ],
  histories: HISTORIES,
  label: (stops) => stops.join('; ') || 'nothing',
  resolve: (stops) => stops,
  model: (stops) => {
    const spent = { losses: 0, holds: 0, fetches: 0, hooks: 0 };
    let attempt = 1;
    let waits = 0;

    for (const stop of stops) {
      if (stop === 'unclaimed') {
        continue;
      }
      if (stop === 'limited on a retry by a person') {
        attempt += 1;
        spent.hooks = 0;
        waits = 0;
        continue;
      }
      const { of, most, failure } = BUDGETS[stop];

      spent[of] += 1;
      if (spent[of] === most) {
        return { state: 'failed', failure, attempts: most, attempt };
      }
      waits = waitAfter(stop, spent[of]);
      if (of !== 'hooks') {
        attempt += 1;
        spent.hooks = 0;
      }
    }

    return { state: 'queued', waits, attempt };
  },
  driver: noting((stops, observe) => {
    let now = new Date(Date.UTC(2026, 11, 10, 12));
    let run = Run.enqueue({
      id: RunId.of('run_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      harness: HarnessId.of('claude-code'),
      ...orderedFor.holdingTurn('task_1', 0),
      spec: RunSpec.of({
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      }),
    });
    let waits = 0;

    for (const stop of stops) {
      run = stoppedBy(run.claim(claimer(RUNNER), now), stop, now);
      if (run.hasEnded) {
        break;
      }

      const from = run.requeueCount.claimableFrom;

      // Given back, it still waits from when it was last put back.
      waits =
        stop === 'unclaimed'
          ? waits
          : from
            ? (from.getTime() - now.getTime()) / 1000
            : 0;
      // The next runner claims it as soon as it may.
      now = new Date(Math.max(from?.getTime() ?? 0, now.getTime()) + 90_000);
    }

    observe(
      'run',
      run.hasEnded
        ? {
            state: run.state,
            failure: run.outcome?.failure?.code,
            attempts: run.outcome?.attempts,
            attempt: run.attempt.number,
          }
        : { state: run.state, waits, attempt: run.attempt.number },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'run',
      'each cause has a budget of its own',
      seen(observations, 'run'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each cause has a budget of its own',
      history: { enumerated: 1 },
      corrupt: saying('run', 'nothing'),
    },
  ],
});
