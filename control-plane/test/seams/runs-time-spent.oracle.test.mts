// How long a run waited for a runner and how long it worked, however often it was stopped, paused and queued again.
//
//   claimed, started, handed over, kept, answered  // → its work until it handed over, not the wait for a person
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer, orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const START = Date.UTC(2026, 11, 10, 12);
const RUNNER = RunnerId.of('runner_1');
const IMAGE = RunnerImage.of(`ghcr.io/acme/widgets@sha256:${'a'.repeat(64)}`);
const REPORT = HandoverReport.of({
  handover: Handover.of({ next: 'review', note: 'Which queue?' }),
});
const CLEAN = RunOutcome.of({ exitCode: ExitCode.of(0), failed: false });

const STEPS = {
  claimed: (run: Run, now: Date) => run.claim(claimer(RUNNER), now),
  started: (run: Run, now: Date) => run.startedIn(RUNNER, IMAGE, now),
  'timed out': (run: Run, now: Date) => run.timedOut(RUNNER, now),
  'hooks unanswered': (run: Run, now: Date) =>
    run.requeue(RUNNER, now, 'no answer'),
  unclaimed: (run: Run, now: Date) => run.unclaimedBy(RUNNER, now),
  'handed over': (run: Run, now: Date) =>
    run.reportTurn(RUNNER, CLEAN, REPORT, now),
  completed: (run: Run, now: Date) =>
    run.complete(RUNNER, CLEAN, HandoverReport.none(), now),
  kept: (run: Run, now: Date) => run.keep(run.attempt, now),
  answered: (run: Run, now: Date) =>
    run.resumed(run.attempt, 'answered', [], now),
  cancelled: (run: Run, now: Date) => run.cancel('its task moved on', now).run,
} as const;

type Step = keyof typeof STEPS;

const NAMES = [
  'claimed',
  'started',
  'timed out',
  'hooks unanswered',
  'unclaimed',
  'handed over',
  'completed',
  'kept',
  'answered',
  'cancelled',
] as const satisfies readonly Step[];

type Place = 'queued' | 'claimed' | 'working' | 'pending' | 'kept' | 'ended';

// Where each step leads. One not listed is refused, or changes nothing.
const LEADS: Readonly<Record<Place, Partial<Record<Step, Place>>>> = {
  queued: { claimed: 'claimed', cancelled: 'ended' },
  claimed: {
    started: 'working',
    'timed out': 'queued',
    'hooks unanswered': 'queued',
    unclaimed: 'queued',
    'handed over': 'pending',
    completed: 'ended',
  },
  working: {
    'timed out': 'queued',
    'hooks unanswered': 'queued',
    'handed over': 'pending',
    completed: 'ended',
  },
  pending: { kept: 'kept', answered: 'queued', cancelled: 'ended' },
  kept: { answered: 'queued', cancelled: 'ended' },
  ended: {},
};

// Each step comes twice as long after the one before, so no two sets of waits add up to the same. All are longer than a run whose hooks nobody answered waits to be claimed again.
const secondsAt = (index: number): number => 10 * (2 ** (index + 1) - 1);

oracleProperty({
  id: 'runs-time-spent',
  law: {
    statement:
      'A run waited for as long as it was on the queue or claimed and not started, in all its attempts together, and worked for as long as it was started. The time a person takes to answer counts as neither. It first started when the first of its attempts did. One that ends while it is paused ended when it paused. Cancelled while a runner has it, it ends once it leaves that runner, or, if it hands over, once its task decides.',
    authority:
      "run.time-spent.spec.ts: 'counts the queue up to its start and its work up to its hand-over', 'leaves out the days a person takes to review a kept turn', 'adds every turn, and the queue of each, but not the wait between them', 'keeps the work of an attempt whose runner was lost, and queues it again', and 'counts only the queue of a run that never started'. run.aggregate.spec.ts: 'ends stopped, not queued, when a stop was requested while its hooks were called' and 'ends as stopped instead of going back on the queue when its runner was lost after a stop request'. run.turn.spec.ts: 'ends stopped when a stop came in while its requester decided'.",
    limits:
      'One runner. Shows the time up to when it last left the queue or its work, not one still going on.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.spentUntil',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.backOnTheQueue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.unclaimedBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.exhaust',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requeue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.reportTurn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedAsItPaused',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedAsStopped',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedUnstarted',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.startedIn',
    'src/contexts/runs/domain/value-objects/time-spent.vo.ts#TimeSpent.startedAfter',
    'src/contexts/runs/domain/value-objects/time-spent.vo.ts#TimeSpent.queuedBetween',
    'src/contexts/runs/domain/value-objects/time-spent.vo.ts#TimeSpent.ranBetween',
  ],
  histories: [
    ...sequences(NAMES, 4),
    ...sequences(NAMES, 4).map((steps): readonly Step[] => [
      'claimed',
      'started',
      'handed over',
      ...steps,
    ]),
    ...sequences(NAMES, 3).map((steps): readonly Step[] => [
      'claimed',
      'started',
      'timed out',
      'claimed',
      'started',
      ...steps,
    ]),
  ],
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    let at: Place = 'queued';
    let timedOut = 0;
    let stopping = false;
    let since = 0;
    let waited = 0;
    let worked = 0;
    let firstStarted: number | null = null;
    let ended: number | null = null;

    for (const [index, step] of steps.entries()) {
      const leads: Place | undefined = LEADS[at][step];
      const now = secondsAt(index);

      if (step === 'cancelled' && (at === 'claimed' || at === 'working')) {
        stopping = true;
      }
      if (leads === undefined) {
        continue;
      }
      timedOut += step === 'timed out' ? 1 : 0;

      const stops: boolean =
        stopping && (leads === 'queued' || leads === 'kept');
      // The third time-out ends it, as runs-retries says.
      const next: Place = stops || timedOut === 3 ? 'ended' : leads;

      if (next === 'ended') {
        ended = !stops && (at === 'pending' || at === 'kept') ? since : now;
      }
      if (next !== 'claimed' && next !== 'kept') {
        if (at === 'queued' || at === 'claimed') {
          waited += now - since;
        } else if (at === 'working') {
          worked += now - since;
        }
        since = now;
      }
      if (next === 'working') {
        firstStarted ??= now;
      }
      at = next;
    }

    return { waited, worked, firstStarted, ended };
  },
  driver: noting((steps, observe) => {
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
      now: new Date(START),
    });

    for (const [index, step] of steps.entries()) {
      try {
        run = STEPS[step](run, new Date(START + secondsAt(index) * 1000));
      } catch (error) {
        if (!(error instanceof InvalidRunTransitionError)) {
          throw error;
        }
      }
    }

    const secondsOf = (date: Date | null) =>
      date && (date.getTime() - START) / 1000;

    observe('time', {
      waited: run.spent.queuedMs / 1000,
      worked: run.spent.runningMs / 1000,
      firstStarted: secondsOf(run.spent.firstStartedAt),
      ended: secondsOf(run.endedAt),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'time',
      'waits and works count, a person’s time does not',
      seen(observations, 'time'),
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
      law: 'waits and works count, a person’s time does not',
      history: { enumerated: 1 },
      corrupt: saying('time', 'nothing'),
    },
  ],
});
