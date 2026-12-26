// How a run of any order moves from attempt to attempt, and how it ends, after every step of its life.
//
//   a trial: a claims, a asks a person, a times out  // → failed: it does not ask again
//   a claims, stopped, a times out                   // → completed as stopped, not queued
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  distinct,
  type History,
  labelOf,
  lifeByRule,
  lifeLived,
  only,
  ORDERERS,
  type Step,
} from './run-lives';

// What one runner, the sweeper, a person and its task do.
const STEPS: readonly Step[] = [
  'a claims',
  'a starts',
  'a gives it back',
  'a gets no answer from its hooks',
  'a times out',
  'a asks a person',
  'a completes',
  'a fails',
  'a hands over',
  'a reports a failed turn',
  'a meets the usage limit',
  'a is refused its credential',
  'a may not use its secrets any more',
  'a is refused a key of its own',
  'a cannot fetch',
  '60 s pass',
  'swept',
  'kept',
  'answered',
  'messaged',
  'answered, naming no turn',
  'decided on another turn',
  'finished',
  'stopped',
  'cancelled',
  'cancelled if queued',
];

const LOST: readonly Step[] = ['a claims', 'a times out'];
const SWEPT: readonly Step[] = ['a claims', '60 s pass', 'swept'];
const PAUSED: readonly Step[] = ['a claims', 'a starts', 'a hands over'];
const UNANSWERED: readonly Step[] = [
  'a claims',
  'a gets no answer from its hooks',
  '5 min pass',
];

// Where a life has come to before the steps that are listed.
const BEFORE: readonly (readonly Step[])[] = [
  [],
  ['a claims'],
  LOST,
  ['a claims', 'a starts'],
  ['a claims', 'stopped'],
  ['a claims', 'a asks a person'],
  ['a claims', 'a completes'],
  PAUSED,
  [...PAUSED, '60 s pass', 'kept'],
  [...PAUSED, '60 s pass', 'stopped'],
  // One loss from its last.
  [...LOST, ...SWEPT, 'a claims'],
  [...LOST, ...PAUSED, 'answered', ...SWEPT, 'a claims'],
  // One unanswered start from its last.
  [
    ...UNANSWERED,
    ...UNANSWERED,
    ...UNANSWERED,
    ...UNANSWERED,
    ...UNANSWERED,
    'a claims',
  ],
];

const moved = only(
  'taken',
  'state',
  'attempt',
  'stopAskedAt',
  'outcome',
  'endedAt',
  'heads',
  'goesOnWith',
  'answered',
  'toldEnds',
  'tells',
);

oracleProperty({
  id: 'runs-lives',
  law: {
    statement:
      'A run makes a new attempt only when it lost its runner, timed out, met a hold of its model account that it waits out, could not fetch, or goes on after it was suspended, one at a time. Three losses end it, or the first loss after it asked a person. So do six times in a row that its hooks go unanswered. Only a run whose task decides on it is suspended; any other ends when it hands over. An answer that names no turn wakes it only once its task kept the turn for a person, and what is decided on the turn of another attempt changes nothing. Once asked to stop it never goes back on the queue. It has an outcome once suspended or ended, and an end time once ended. A suspended run that is finished or cancelled ended when it was suspended. Whatever comes after its end changes nothing, and it says once that it ended. It keeps the commits its runner reported when it handed over or ended, and goes on with the harness session and the ask of its last hand-over. Cancelling it says whether it was queued, claimed, suspended or ended, and whether an agent may have worked in it. Cancelling it only if queued says claimed when it is suspended too. After each step it tells the rest of Spotlight what became of it, once, with the runner, the attempt and the time where that event has them: also that a runner lost it, that it paused when it handed over or goes on at once, at most once for each turn, and how it ended, with the report only when its runner’s report is what ended it.',
    authority:
      "run.aggregate.spec.ts: 'goes back on the queue for someone else, counting the attempt', 'is exhausted rather than requeued for ever', 'ends failed, saying its hooks could not be called, the sixth time it is requeued', 'goes back on the queue as it was, counting neither an attempt nor a requeue', 'waits to be claimed again without spending an attempt', 'ends as stopped instead of going back on the queue when its runner was lost after a stop request', 'ends stopped, not queued, when a stop was requested while its hooks were called', 'keeps the first request when told twice', 'leaves a claimed run alone when cancelling only a queued one', and 'records that it asked a person only when its policy records asks'. run.turn.spec.ts: 'completes the turn of a run that does not hold it, such as a chat’s', and 'ends as its turn ended, pending or kept'. run.usage-limited.spec.ts and run.unfetched.spec.ts say what waits out a hold or a failed fetch. run.turn.spec.ts: 'marks the pause it never marked when an answer comes before its requester kept it', 'goes back on the queue when a person answered the turn it kept, marking no second pause', 'goes back on the queue when messages came in after its requester kept the turn, marking no second pause', 'keeps the heads its runner reported while it waits', 'is resumed once, never for an older attempt', 'is kept once, and never for another attempt', 'finishes only the turn of its attempt', and 'is never resumed by an answer that was not to its turn while its requester still decides'. RunCancelled: 'The failure in its own work its last attempt ended with, when it waited on the queue to try again: never an outside stop.' That a run that asked a person is not tried again is the code's own, and so are that one lost before it started counts as started, and that cancelling only a queued one says claimed of a suspended one.",
    limits:
      'One runner, and no run reserved for one. How often a hold or a failed fetch is tried again is in runs-retries. Not failed provisioning, and not whose run an event names.',
  },
  owns: [
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.timedOut',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.complete',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.afterTheHold',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.fetchedAgainAt',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.startedIn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.askedAPersonBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedUnstarted',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedAsItPaused',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.cancelQueued',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedInItsWork',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.paused',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.stoppingAt',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.usedItsOwnKey',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.lostTo',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.exhaust',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.expiredLeases',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.backOnTheQueue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.unclaimedBy',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requeue',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.reportTurn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedTurn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.keep',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.suspendedOn',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.resumed',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.finished',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.requestStop',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.cancel',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.cancelledIfQueued',
    'src/contexts/runs/domain/aggregates/run.aggregate.ts#Run.endedAsStopped',
  ],
  histories: distinct(
    ORDERERS.flatMap((by) =>
      BEFORE.flatMap((first) =>
        sequences(STEPS, 2).map((steps): History => ({
          by,
          steps: [...first, ...steps],
        })),
      ),
    ),
  ),
  label: labelOf,
  resolve: (history: History) => history,
  model: (history) => moved(lifeByRule(history)),
  driver: noting((history, observe) => {
    observe('life', moved(lifeLived(history)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'life',
      'goes on and ends as the rules say',
      seen(observations, 'life'),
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
      law: 'goes on and ends as the rules say',
      history: { enumerated: 1 },
      corrupt: saying('life', []),
    },
  ],
});
