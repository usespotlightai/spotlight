// How a run of a task pauses, goes on and ends, whatever runners, people and its task do in between.
//
//   handed over, stopped, answered  // → ended, stopped: a stop wins over an answer
//   handed over, stopped, finished  // → completed: what it handed over stands
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  claimer,
  leaseEndOf,
  orderedFor,
} from '@runs/domain/aggregates/run.fake-spec';
import { InvalidRunTransitionError } from '@runs/domain/exceptions/invalid-run-transition.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 11, 10, 12));
const RUNNER = RunnerId.of('runner_1');
const REPORT = HandoverReport.of({
  handover: Handover.of({ next: 'review', note: 'Which queue?' }),
});
const ending = (failed: boolean): RunOutcome =>
  RunOutcome.of({ exitCode: ExitCode.of(failed ? 1 : 0), failed });

const STEPS = {
  claimed: (run: Run) => run.claim(claimer(RUNNER), NOW),
  'runner lost': (run: Run) =>
    run.expireLease(run.leaseExpiresAt ? leaseEndOf(run) : NOW),
  'handed over': (run: Run) =>
    run.reportTurn(RUNNER, ending(false), REPORT, NOW),
  failed: (run: Run) => run.reportTurn(RUNNER, ending(true), REPORT, NOW),
  kept: (run: Run) => run.keep(run.attempt, NOW),
  answered: (run: Run) => run.resumed(run.attempt, 'answered', [], NOW),
  finished: (run: Run) => run.finished(run.attempt),
  stopped: (run: Run) => run.requestStop(NOW),
  cancelled: (run: Run) => run.cancel('its task moved on', NOW).run,
} as const;

type Step = keyof typeof STEPS;

const NAMES = [
  'claimed',
  'runner lost',
  'handed over',
  'failed',
  'kept',
  'answered',
  'finished',
  'stopped',
  'cancelled',
] as const satisfies readonly Step[];

type Place = 'queued' | 'claimed' | 'pending' | 'kept' | 'ended';

interface Known {
  readonly at: Place;
  readonly stopping: boolean;
  readonly how: string | null;
  readonly lost: number;
  readonly attempt: number;
}

const QUEUED: Known = {
  at: 'queued',
  stopping: false,
  how: null,
  lost: 0,
  attempt: 1,
};

// What each step does in each place. A step not listed is refused.
const goingOn = (known: Known): Known => ({
  ...known,
  at: 'queued',
  attempt: known.attempt + 1,
});
const ended = (known: Known, how: string): Known => ({
  ...known,
  at: 'ended',
  how,
});
const unlessStopping =
  (next: (known: Known) => Known) =>
  (known: Known): Known =>
    known.stopping ? ended(known, 'stopped') : next(known);
const same = (known: Known): Known => known;
const stopping = (known: Known): Known => ({ ...known, stopping: true });
const NOT_PAUSED = { kept: same, answered: same, finished: same } as const;

const MOVES: Readonly<
  Record<Place, Partial<Record<Step, (known: Known) => Known>>>
> = {
  queued: {
    ...NOT_PAUSED,
    claimed: (known) => ({ ...known, at: 'claimed' }),
    cancelled: (known) => ended(known, 'cancelled'),
  },
  claimed: {
    ...NOT_PAUSED,
    'runner lost': unlessStopping((known) =>
      known.lost === 2
        ? ended(known, 'runner-lost')
        : goingOn({ ...known, lost: known.lost + 1 }),
    ),
    'handed over': (known) => ({ ...known, at: 'pending' }),
    failed: (known) => ended(known, 'exited'),
    stopped: stopping,
    cancelled: stopping,
  },
  pending: {
    kept: unlessStopping((known) => ({ ...known, at: 'kept' })),
    answered: unlessStopping(goingOn),
    finished: (known) => ended(known, 'completed'),
    stopped: stopping,
    cancelled: (known) => ended(known, 'completed'),
  },
  kept: {
    kept: same,
    answered: goingOn,
    finished: (known) => ended(known, 'completed'),
    stopped: (known) => ended(known, 'stopped'),
    cancelled: (known) => ended(known, 'completed'),
  },
  ended: { ...NOT_PAUSED, cancelled: same },
};

const placeOf = (run: Run): Place => {
  if (run.hasEnded) {
    return 'ended';
  }
  if (run.state === 'suspended') {
    return run.turn?.pending === true ? 'pending' : 'kept';
  }

  return run.state === 'claimed' ? 'claimed' : 'queued';
};

const howOf = (outcome: RunOutcome): string =>
  outcome.stopped ? 'stopped' : (outcome.failure?.code ?? 'completed');

const ENDINGS = ['run.ended', 'run.cancelled', 'run.exhausted'];

oracleProperty({
  id: 'runs-endings',
  law: {
    statement:
      'A run that hands over pauses until its task keeps the turn for a person, lets it go on, or finishes it. A stop ends it as stopped wherever it would otherwise wait or run again, but what it handed over stands once its task finishes or cancels it. A cancelled run that a runner works on is stopped. It loses three runners at most, pauses not counted. Once ended it stays so, and it says once that it ended.',
    authority:
      "run.turn.spec.ts: 'suspends under a stop request too, so the hand-over still goes through its requester', 'ends stopped when a stop came in while its requester decided', 'ends stopped instead when a stop came in during the turn', 'completes as reported though a stop came in during the turn', 'ends stopped at once when it waits for a person', 'ends as its turn ended, pending or kept', and 'does not count waiting for a person against the attempts a lost runner is given'. run.lifecycle.spec.ts: 'stays ended once it ends, whatever comes after', and 'records its end once, and only when it ends'. run.aggregate.spec.ts: 'only requests a stop of a run that is already being worked'.",
    limits:
      'One runner. runs-retries covers the other reasons to try again. Not when it says that it paused.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.reportTurn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.keep',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.resumed',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.finished',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requestStop',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.cancel',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedAsItPaused',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.lostTo',
  ],
  histories: [
    ...sequences(NAMES, 4),
    ...sequences(NAMES, 4).map((steps): readonly Step[] => [
      'claimed',
      'handed over',
      ...steps,
    ]),
    ...sequences(NAMES, 3).map((steps): readonly Step[] => [
      'claimed',
      'runner lost',
      'claimed',
      'runner lost',
      ...steps,
    ]),
  ],
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    let known = QUEUED;
    const refused: Step[] = [];

    for (const step of steps) {
      const move = MOVES[known.at][step];

      if (move) {
        known = move(known);
      } else {
        refused.push(step);
      }
    }

    return {
      at: known.at,
      how: known.how,
      attempt: known.attempt,
      refused,
      saidItEnded: known.at === 'ended' ? 1 : 0,
    };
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
    });
    const refused: Step[] = [];
    let saidItEnded = 0;

    for (const step of steps) {
      try {
        run = STEPS[step](run);
      } catch (error) {
        if (!(error instanceof InvalidRunTransitionError)) {
          throw error;
        }
        refused.push(step);
      }
      saidItEnded += run
        .pullEvents()
        .filter((each) => ENDINGS.includes(each.kind)).length;
    }

    observe('run', {
      at: placeOf(run),
      how: run.outcome && run.hasEnded ? howOf(run.outcome) : null,
      attempt: run.attempt.number,
      refused,
      saidItEnded,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'run',
      'pauses, goes on and ends once',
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
      law: 'pauses, goes on and ends once',
      history: { enumerated: 1 },
      corrupt: saying('run', 'nothing'),
    },
  ],
});
