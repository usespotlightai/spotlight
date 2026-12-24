// What a replay's result shows beside its baseline's for one task, whatever became of each attempt.
//
//   the candidate passed one of two, the live config both  // → 50% beside 100%, and what an attempt cost more
//   an attempt still runs                                  // → no costs yet
import { aReplay } from '@replays/domain/replays.fake-spec';
import {
  type EntryComparison,
  taskComparisons,
} from '@replays/domain/services/replay-results';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  type EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

interface Attempt {
  readonly ended: boolean;
  // Everything that was to check or judge it did.
  readonly concluded: boolean;
  readonly passed: boolean | null;
  readonly score: number | null;
  readonly pair: 'win' | 'loss' | 'tie' | null;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
  readonly ms: number | null;
  readonly steps: number | null;
}

const ATTEMPTS = {
  passed: {
    ended: true,
    concluded: true,
    passed: true,
    score: 1,
    pair: 'win',
    cost: { amount: 2, currency: 'USD' },
    ms: 100,
    steps: 10,
  },
  failed: {
    ended: true,
    concluded: true,
    passed: false,
    score: 0.5,
    pair: 'loss',
    cost: { amount: 6, currency: 'USD' },
    ms: 400,
    steps: null,
  },
  unscored: {
    ended: true,
    concluded: true,
    passed: null,
    score: null,
    pair: null,
    cost: null,
    ms: null,
    steps: 40,
  },
  'passed, paid in euros': {
    ended: true,
    concluded: true,
    passed: true,
    score: 0.75,
    pair: 'tie',
    cost: { amount: 100, currency: 'EUR' },
    ms: 200,
    steps: 20,
  },
  'passed its checks, still to be judged': {
    ended: true,
    concluded: false,
    passed: true,
    score: null,
    pair: null,
    cost: { amount: 4, currency: 'USD' },
    ms: 300,
    steps: 30,
  },
  'still running': {
    ended: false,
    concluded: false,
    passed: null,
    score: null,
    pair: null,
    cost: null,
    ms: null,
    steps: null,
  },
} as const satisfies Record<string, Attempt>;

type Kind = keyof typeof ATTEMPTS;

const KINDS: readonly Kind[] = [
  'passed',
  'failed',
  'unscored',
  'passed, paid in euros',
  'passed its checks, still to be judged',
  'still running',
];

interface History {
  readonly candidate: readonly Kind[];
  // Null where there is no baseline; empty where it did not replay this task.
  readonly baseline: readonly Kind[] | null;
  readonly rubrics: 'the same' | 'another one';
}

const TASK = 'the_task';
const OTHER = 'another_task';

const BASE = aReplay({ count: 1 }).outcome();

const entriesOf = (
  side: string,
  task: string,
  kinds: readonly Kind[],
  from: number,
): readonly EntryOutcome[] =>
  kinds.map((kind, at): EntryOutcome => {
    const attempt: Attempt = ATTEMPTS[kind];

    return {
      position: from + at,
      original: RunId.of(`run_of_${task}`),
      taskId: TaskId.of(task),
      repeat: at + 1,
      run: RunId.of(`${side}_${task}_${at}`),
      hasEnded: attempt.ended,
      ending: attempt.ended ? 'completed' : null,
      concluded: attempt.concluded,
      succeeded: attempt.passed,
      reasons: [],
      measures: attempt.ended
        ? {
            steps: attempt.steps,
            errors: 0,
            ms: attempt.ms,
            harnessCost:
              attempt.cost &&
              Money.of(attempt.cost.amount, attempt.cost.currency),
            meteredCalls: 0,
            meteredCost: null,
            tokens: null,
          }
        : null,
      verdict: attempt.score === null ? null : { value: attempt.score },
      pair: attempt.pair,
      secondJudging: null,
      judgeAgreed: null,
      claimShown: null,
      claimMarking: false,
      checks: null,
      recheck: null,
      checksFlipped: null,
      spent: ModelSpent.none(),
    };
  });

const outcomeOf = (
  side: string,
  kinds: readonly Kind[],
  rubric: string,
): ReplayOutcome =>
  ReplayOutcome.of({
    id: BASE.id,
    setId: BASE.setId,
    candidateId: BASE.candidateId,
    searchId: BASE.searchId,
    current: BASE.current,
    startedAt: BASE.startedAt,
    endedAt: BASE.endedAt,
    calibration: BASE.calibration,
    servesAsBaseline: BASE.servesAsBaseline,
    healthSampleGroup: BASE.healthSampleGroup,
    sampledAt: BASE.sampledAt,
    currency: 'USD',
    repeats: 2,
    rubricVersion: RubricVersion.of(rubric.repeat(64)),
    runSubset: null,
    referenceReplayId: null,
    pairwiseReferenceId: null,
    originals: [TASK, OTHER].map((task) => RunId.of(`run_of_${task}`)),
    // The last attempt comes first.
    entries: [
      ...entriesOf(side, OTHER, ['failed'], 0),
      ...entriesOf(side, TASK, kinds, 5),
    ].reverse(),
  });

const mean = (values: readonly (number | null)[]): number | null => {
  const known = values.filter((each) => each !== null);

  return known.length === 0
    ? null
    : known.reduce((sum, each) => sum + each, 0) / known.length;
};

const shownOf = (compared: EntryComparison) => ({
  task: compared.taskId,
  original: compared.original,
  position: compared.position,
  candidate: compared.candidate.map((each) => each.run?.value),
  baseline: compared.baseline.map((each) => each.run?.value),
  candidateSuccess: compared.candidateSuccess,
  baselineSuccess: compared.baselineSuccess,
  cost: compared.costDelta,
  ms: compared.msDelta,
  steps: compared.stepsDelta,
  score: compared.scoreDelta,
  notComparedBecause: compared.scoreUncompared,
  pair: compared.pair,
});

oracleProperty({
  id: 'replays-task-comparisons',
  law: {
    statement:
      'For each task it is asked about, a comparison shows the attempts of both sides in the order of their places. A side’s success is the share that passed of the attempts that concluded with a pass or a fail. What an attempt cost, took and needed of steps is compared by the means of those that tell, once every attempt of both sides ended, and costs only in the candidate’s currency. Scores are compared by their means, where both sides have some by one rubric; else it says why not. Side by side the candidate won when more of its attempts won than lost.',
    authority:
      "replay-results.spec.ts: 'sets each task against the baseline, with deltas once both ended, and no regression from one attempt against one', 'compares no scores the two judged by other rubrics, and says why', 'compares only the runs it receives, when it receives some', 'has nothing to set a task against without a baseline', 'rates each task by the mean of its repeats, then the tasks evenly, with an interval over the tasks'. That a mean leaves out the attempts that do not tell is the code’s own.",
    limits:
      'One or two attempts of a side. Which tasks regressed, and their order, are in replays-regressions.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-results.ts#taskComparisons',
    'src/contexts/replays/domain/services/replay-results.ts#scoresOf',
    'src/contexts/replays/domain/services/replay-results.ts#judgedIn',
    'src/contexts/replays/domain/services/replay-results.ts#successOf',
    'src/contexts/replays/domain/services/replay-results.ts#meanOver',
    'src/contexts/replays/domain/services/replay-results.ts#costIn',
    'src/contexts/replays/domain/services/replay-results.ts#pairOutcomeOf',
  ],
  histories: sequences(KINDS, 2)
    .filter((candidate) => candidate.length > 0)
    .flatMap((candidate) =>
      [...sequences(KINDS, 2), null].flatMap((baseline) =>
        (['the same', 'another one'] as const).map((rubrics): History => ({
          candidate,
          baseline,
          rubrics,
        })),
      ),
    ),
  label: ({ candidate, baseline, rubrics }) =>
    `${candidate.join(' and ')}; against ${baseline === null ? 'no baseline' : baseline.join(' and ') || 'one without the task'}; rubric: ${rubrics}`,
  resolve: (history: History) => history,
  model: ({ candidate, baseline, rubrics }) => {
    const ours = candidate.map((kind): Attempt => ATTEMPTS[kind]);
    const theirs = (baseline ?? []).map((kind): Attempt => ATTEMPTS[kind]);
    const successOf = (attempts: readonly Attempt[]): number | null =>
      mean(
        attempts.map((each) =>
          each.concluded && each.passed !== null ? Number(each.passed) : null,
        ),
      );
    const change = (of: (attempt: Attempt) => number | null): number | null => {
      const [mine, other] = [mean(ours.map(of)), mean(theirs.map(of))];

      return mine === null || other === null ? null : mine - other;
    };
    const bothEnded =
      theirs.length > 0 && [...ours, ...theirs].every((each) => each.ended);
    const bothScored = [ours, theirs].every((attempts) =>
      attempts.some((each) => each.score !== null),
    );
    const won = ours.filter((each) => each.pair === 'win').length;
    const lost = ours.filter((each) => each.pair === 'loss').length;

    return [
      {
        task: TASK,
        original: `run_of_${TASK}`,
        position: 5,
        candidate: ours.map((_, at) => `candidate_${TASK}_${at}`),
        baseline: theirs.map((_, at) => `baseline_${TASK}_${at}`),
        candidateSuccess: successOf(ours),
        baselineSuccess: successOf(theirs),
        cost: bothEnded
          ? change((each) =>
              each.cost?.currency === 'USD' ? each.cost.amount : null,
            )
          : null,
        ms: bothEnded ? change((each) => each.ms) : null,
        steps: bothEnded ? change((each) => each.steps) : null,
        score:
          bothScored && rubrics === 'the same'
            ? change((each) => each.score)
            : null,
        notComparedBecause: !bothScored
          ? 'unjudged'
          : rubrics === 'the same'
            ? null
            : 'other-rubric',
        pair: ours.every((each) => each.pair === null)
          ? null
          : won > lost
            ? 'win'
            : lost > won
              ? 'loss'
              : 'tie',
      },
    ];
  },
  driver: noting(({ candidate, baseline, rubrics }, observe) => {
    observe(
      'compared',
      taskComparisons(
        outcomeOf('candidate', candidate, 'a'),
        baseline &&
          outcomeOf('baseline', baseline, rubrics === 'the same' ? 'a' : 'b'),
        [RunId.of(`run_of_${TASK}`)],
      ).map(shownOf),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'compared',
      'the task is set against the baseline',
      seen(observations, 'compared'),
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
      name: 'it compares nothing',
      law: 'the task is set against the baseline',
      history: { enumerated: 0 },
      corrupt: saying('compared', []),
    },
  ],
});
