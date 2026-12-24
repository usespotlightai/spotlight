// A run that is written to its row and read back after every step of a long life.
//
//   a claims, a starts, a hands over, kept, answered, …  // → after each step, as if it had never been stored
import { Run } from '@runs/domain/aggregates/run.aggregate';
import {
  stageFrom,
  stageRowOf,
} from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import {
  differs,
  type GeneratedHistories,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';

import { noting, saying, seen } from './histories';
import {
  ALL_STEPS,
  type History,
  type Life,
  lifeByRule,
  lifeLived,
  ORDERERS,
  type OrderedBy,
  type Step,
} from './run-lives';

const storedAndRead = (run: Run): Run =>
  Run.rehydrate({
    ...run,
    ...run.ordered,
    attempt: run.attempt.number,
    suspendedAttempts: run.suspendedAttempts.map((each) => each.number),
    unfetchedAttempts: run.unfetchedAttempts.map((each) => each.number),
    heldAttempts: run.heldAttempts.map((each) => each.number),
    timedOutAttempts: run.timedOutAttempts.map((each) => each.number),
    retryProbeAttempts: run.retryProbeAttempts.map((each) => each.number),
    stage: stageFrom({ id: run.id.value, ...stageRowOf(run.stage) }),
  });

const LONGEST = 50;

const WAYS = {
  'is reserved for a runner': ({ reservedFor }: Life) => reservedFor !== null,
  'waits on the queue again': ({ state, attempt }: Life) =>
    state === 'queued' && attempt > 1,
  'is claimed and started': ({ state, startedAt }: Life) =>
    state === 'claimed' && startedAt !== null,
  'is asked to stop while claimed': ({ state, stopAskedAt }: Life) =>
    state === 'claimed' && stopAskedAt !== null,
  'is paused': ({ turn }: Life) => turn?.decided === 'pending',
  'is asked to stop while paused': ({ turn, stopAskedAt }: Life) =>
    turn !== null && stopAskedAt !== null,
  'is kept for a person': ({ turn }: Life) => turn?.decided === 'kept',
  'ended by its runner': ({ endedAt, runner }: Life) =>
    endedAt !== null && runner !== null,
  'lost its last runner': ({ outcome }: Life) =>
    outcome?.how === 'runner-lost' && outcome.tries === 3,
  'timed out after it asked a person': ({ outcome }: Life) =>
    outcome?.how === 'timed-out' && outcome.tries === 1,
  'got no answer from its hooks': ({ outcome }: Life) =>
    outcome?.how === 'start-gate-unanswered',
  'is cancelled': ({ state }: Life) => state === 'cancelled',
  'ended as stopped': ({ outcome }: Life) => outcome?.how === 'stopped',
} as const satisfies Record<string, (life: Life) => boolean>;

type Way = keyof typeof WAYS;

const STATES: readonly Way[] = [
  'is reserved for a runner',
  'waits on the queue again',
  'is claimed and started',
  'is asked to stop while claimed',
  'is paused',
  'is asked to stop while paused',
  'is kept for a person',
  'ended by its runner',
  'lost its last runner',
  'timed out after it asked a person',
  'got no answer from its hooks',
  'is cancelled',
  'ended as stopped',
];

const starting = (
  enters: Way,
  by: OrderedBy,
  ...steps: readonly Step[]
): {
  readonly name: string;
  readonly enters: readonly Way[];
  readonly build: (generated: History) => History;
} => ({
  name: `a run that ${enters}`,
  enters: [enters],
  build: (generated) => ({
    by,
    steps: [...steps, ...generated.steps].slice(0, LONGEST),
  }),
});

const SWEPT: readonly Step[] = ['a claims', '60 s pass', 'swept'];
const UNANSWERED: readonly Step[] = [
  'a claims',
  'a gets no answer from its hooks',
  '5 min pass',
];

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...ALL_STEPS) },
  // Else most lives stay on the queue, or end soon.
  {
    weight: 1,
    arbitrary: fc.constantFrom<Step>(
      'a claims',
      'b claims',
      'a starts',
      'a hands over',
      'b hands over',
      'kept',
      'answered',
      '60 s pass',
      'swept',
    ),
  },
);

const histories: GeneratedHistories<History> = {
  arbitrary: fc.record({
    by: fc.oneof(
      { weight: 4, arbitrary: fc.constant<OrderedBy>('a task') },
      { weight: 3, arbitrary: fc.constantFrom(...ORDERERS) },
    ),
    steps: fc.array(step, { maxLength: LONGEST, size: 'max' }),
  }),
  states: STATES,
  runs: 1_000,
  fixedSeeds: [20261224],
  constructed: [
    starting('is reserved for a runner', 'a task', 'reserved for b'),
    starting('waits on the queue again', 'a task', ...SWEPT),
    starting('is claimed and started', 'a spec', 'a claims', 'a starts'),
    starting(
      'is asked to stop while claimed',
      'a conversation',
      'a claims',
      'stopped',
    ),
    starting('is paused', 'a task', 'a claims', 'a starts', 'a hands over'),
    starting(
      'is asked to stop while paused',
      'a task',
      'a claims',
      'a hands over',
      'stopped',
    ),
    starting(
      'is kept for a person',
      'a task',
      'a claims',
      'a hands over',
      '5 min pass',
      'kept',
    ),
    starting(
      'ended by its runner',
      'a conversation',
      'b claims',
      'b hands over',
    ),
    starting('lost its last runner', 'a task', ...SWEPT, ...SWEPT, ...SWEPT),
    starting(
      'timed out after it asked a person',
      'a trial',
      'a claims',
      'a asks a person',
      'a times out',
    ),
    starting(
      'got no answer from its hooks',
      'a task',
      ...UNANSWERED,
      ...UNANSWERED,
      ...UNANSWERED,
      ...UNANSWERED,
      ...UNANSWERED,
      ...UNANSWERED,
    ),
    starting('is cancelled', 'a spec', 'cancelled'),
    starting(
      'ended as stopped',
      'a task',
      'a claims',
      'stopped',
      'a gives it back',
    ),
  ],
};

oracleProperty({
  id: 'runs-stored',
  law: {
    statement:
      'A run that is written to its row and read back after every step lives as the rules give it, however long: the same state, attempt, image, runner, reservation, lease, start, stop request, turn with its report, outcome and end, and the same answer to each step.',
    authority:
      "run-row.persistence.spec.ts: 'reads each stage with only its own data', and the test this one replaces, 'reads back from its row to the same stage'. The rules are those of runs-claims and runs-lives.",
    limits:
      'The columns of its stage, not the database or its other columns. No report has heads, files or a suggestion.',
  },
  owns: [
    'src/contexts/runs/infrastructure/persistence/drizzle/run-row.persistence.ts#stageRowOf',
    'src/contexts/runs/infrastructure/persistence/drizzle/run-row.persistence.ts#stageFrom',
  ],
  histories,
  resolve: (history: History) => history,
  model: lifeByRule,
  reached: (_history, _trace, lives) =>
    STATES.filter((way) => lives.some(WAYS[way])),
  driver: noting((history, observe) => {
    observe('life', lifeLived(history, storedAndRead));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'life',
      'lives on as it was stored',
      seen(observations, 'life'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it cannot be read',
      law: 'no errors',
      history: { constructed: 'a run that is paused' },
      corrupt: saying('error', 'InconsistentStateError'),
    },
    {
      name: 'nothing is read back',
      law: 'lives on as it was stored',
      history: { constructed: 'a run that is paused' },
      corrupt: saying('life', []),
    },
  ],
});
