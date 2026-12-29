// Whether a config did clearly worse at a task than the live one did, when both tried it a few times.
//
//   live passed 5 of 5, the candidate 1 of 5  // → a regression
//   live passed 1 of 1, the candidate 0 of 1  // → may be chance, so none
import { aReplay } from '@replays/domain/replays.fake-spec';
import {
  chanceWorse,
  type Tally,
  taskComparisons,
} from '@replays/domain/services/replay-results';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import {
  type EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- 1. The chance that one is worse ----

// Every rate from 0 to 1 is as likely before anyone tried. The chance is that of the baseline's rate above the candidate's,
// worked out on angles, where rate = sin(angle)^2, so its steps are not those of the code.
const STEPS = 3_000;

const known = new Map<string, readonly number[]>();

const densityOf = ({ successes, trials }: Tally): readonly number[] => {
  const key = `${successes}/${trials}`;
  const density =
    known.get(key) ??
    Array.from({ length: STEPS + 1 }, (_, at) => {
      const angle = (at / STEPS) * (Math.PI / 2);

      return (
        Math.sin(angle) ** (2 * successes + 1) *
        Math.cos(angle) ** (2 * (trials - successes) + 1)
      );
    });

  known.set(key, density);

  return density;
};

const chanceOf = (candidate: Tally, baseline: Tally): number => {
  const ours = densityOf(candidate);
  const theirs = densityOf(baseline);
  let below = 0;
  let worse = 0;
  let theirsUpTo = 0;

  for (let at = 1; at <= STEPS; at += 1) {
    const before = below;

    below += (ours[at - 1] + ours[at]) / 2;
    worse += (theirs[at - 1] * before + theirs[at] * below) / 2;
    theirsUpTo += (theirs[at - 1] + theirs[at]) / 2;
  }

  return worse / (below * theirsUpTo);
};

// The code adds up 2,048 steps, which is this close for a part of a claim too.
const NEAR = 1e-4;

// Checks pass or fail, and a judge gives an attempt a part of its claims.
const TALLIES: readonly Tally[] = [
  ...[1, 2, 3, 5, 12].flatMap((trials) =>
    Array.from({ length: trials + 1 }, (_, successes) => ({
      successes,
      trials,
    })),
  ),
  { successes: 1 / 6, trials: 1 },
  { successes: 1.5, trials: 2 },
  { successes: 2 / 3, trials: 3 },
  { successes: 4.75, trials: 5 },
  { successes: 71 / 6, trials: 12 },
];

oracleProperty({
  id: 'replays-chance-worse',
  law: {
    statement:
      'The chance that a candidate is worse than its baseline is the chance that its true rate of success is the lower one, when before the attempts every rate was as likely. So it is one half for equal tallies, the two orders add up to one, and it falls as the candidate succeeds more.',
    authority:
      "replay-results.spec.ts: 'puts the chance within the rounding of the exact chance for every whole tally up to the most repeats', whose exact chance takes every rate as likely before the attempts, and 'takes a judge’s score as that share of a success'. The unit tests it replaces: 'puts a tally against itself at even odds', 'gives the two orders chances that add up to one' and 'never makes a candidate likelier worse for succeeding more often'.",
    limits:
      'Right to 1 in 10,000, up to 12 attempts. The three consequences are checked by the value itself.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-results.ts#chanceWorse',
    'src/contexts/replays/domain/services/replay-results.ts#posteriorOf',
  ],
  histories: TALLIES.flatMap((candidate) =>
    TALLIES.map((baseline) => ({ candidate, baseline })),
  ),
  label: ({ candidate, baseline }) =>
    `${candidate.successes} of ${candidate.trials}, against ${baseline.successes} of ${baseline.trials}`,
  resolve: (history) => history,
  model: ({ candidate, baseline }) => chanceOf(candidate, baseline),
  driver: noting(({ candidate, baseline }, observe) => {
    observe('chance', chanceWorse(candidate, baseline));
  }),
  check: (_history, observations, expected): Verdict => {
    const chance = seen(observations, 'chance');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      (typeof chance === 'number' && Math.abs(chance - expected) < NEAR
        ? pass
        : (differs('chance', 'the chance itself', chance, expected) ?? pass))
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it is a little off',
      law: 'the chance itself',
      history: { enumerated: 0 },
      corrupt: saying('chance', 0.501),
    },
  ],
});

// ---- 2. Which tasks regressed ----

const CLAIMS = 4;

interface Attempt {
  // Null when nothing could check it.
  readonly passed: boolean | null;
  // Of its claims, how many the judge found met. Null when nobody judged it.
  readonly met: number | null;
  readonly unfinished?: 'still running' | 'not concluded';
}

const times = (count: number, attempt: Attempt): readonly Attempt[] =>
  Array.from({ length: count }, () => attempt);

const checked = (passes: number, fails: number): readonly Attempt[] => [
  ...times(passes, { passed: true, met: null }),
  ...times(fails, { passed: false, met: null }),
];

const judged = (...met: readonly number[]): readonly Attempt[] =>
  met.map((each) => ({ passed: true, met: each }));

const SIDES = {
  'passed 1 of 1': checked(1, 0),
  'passed 0 of 1': checked(0, 1),
  'passed 2 of 2': checked(2, 0),
  'passed 0 of 2': checked(0, 2),
  'passed 3 of 3': checked(3, 0),
  'passed 1 of 3': checked(1, 2),
  'passed 0 of 3': checked(0, 3),
  'passed 6 of 6': checked(6, 0),
  'passed 4 of 6': checked(4, 2),
  'passed 2 of 6': checked(2, 4),
  'passed 12 of 12': checked(12, 0),
  'passed 0 of 12': checked(0, 12),
  'met all claims, 12 times': judged(...Array.from({ length: 12 }, () => 4)),
  'met no claim, 12 times': judged(...Array.from({ length: 12 }, () => 0)),
  'passed 3 of 3, 2 more unchecked': [
    ...checked(3, 0),
    ...times(2, { passed: null, met: null }),
  ],
  unchecked: times(3, { passed: null, met: null }),
  'unchecked, 12 times': times(12, { passed: null, met: null }),
  'met all claims, 3 times': judged(4, 4, 4),
  'met all claims, 5 times': judged(4, 4, 4, 4, 4),
  'met no claim, 3 times': judged(0, 0, 0),
  'met 1 claim, 5 times': judged(1, 1, 1, 1, 1),
  'met 3, 4 and 2 claims': judged(3, 4, 2),
  'met all claims, 3 times, and failed each check': times(3, {
    passed: false,
    met: 4,
  }),
  'met no claim, and passed 3 of 3, 1 more unjudged': [
    ...judged(0, 0, 0),
    { passed: true, met: null },
  ],
  'met 1 claim, 3 times, with no check': times(3, { passed: null, met: 1 }),
  'passed 3 of 3, 1 more still running': [
    ...checked(3, 0),
    { passed: null, met: null, unfinished: 'still running' },
  ],
  'passed 0 of 3, 1 more not concluded': [
    ...checked(0, 3),
    { passed: null, met: null, unfinished: 'not concluded' },
  ],
} as const satisfies Record<string, readonly Attempt[]>;

type Side = keyof typeof SIDES;

const ALL: readonly Side[] = [
  'passed 1 of 1',
  'passed 0 of 1',
  'passed 2 of 2',
  'passed 0 of 2',
  'passed 3 of 3',
  'passed 1 of 3',
  'passed 0 of 3',
  'passed 6 of 6',
  'passed 4 of 6',
  'passed 2 of 6',
  'passed 12 of 12',
  'passed 0 of 12',
  'met all claims, 12 times',
  'met no claim, 12 times',
  'passed 3 of 3, 2 more unchecked',
  'unchecked',
  'unchecked, 12 times',
  'met all claims, 3 times',
  'met all claims, 5 times',
  'met no claim, 3 times',
  'met 1 claim, 5 times',
  'met 3, 4 and 2 claims',
  'met 1 claim, 3 times, with no check',
  'met all claims, 3 times, and failed each check',
  'met no claim, and passed 3 of 3, 1 more unjudged',
  'passed 3 of 3, 1 more still running',
  'passed 0 of 3, 1 more not concluded',
];

interface Task {
  readonly candidate: Side;
  readonly baseline: Side;
}

interface History {
  readonly task: Task;
  // Another task the two were compared on, before it or after it.
  readonly beside: 'none' | 'a regression after it' | 'an equal one before it';
  // The candidate's entries come in this order.
  readonly order: 'as they ran' | 'the last first';
  readonly rubrics: 'the same' | 'another one';
}

const REGRESSION: Task = {
  candidate: 'passed 0 of 3',
  baseline: 'passed 3 of 3',
};
const EQUAL: Task = { candidate: 'passed 1 of 3', baseline: 'passed 1 of 3' };

const tasksOf = ({ task, beside }: History): readonly Task[] =>
  beside === 'none'
    ? [task]
    : beside === 'a regression after it'
      ? [task, REGRESSION]
      : [EQUAL, task];

const BASE = aReplay({ count: 1 }).outcome();
const RUBRIC = RubricVersion.of('a'.repeat(64));
const OTHER_RUBRIC = RubricVersion.of('b'.repeat(64));

const outcomeOf = (
  sides: readonly Side[],
  name: string,
  rubricVersion: RubricVersion,
  lastFirst: boolean,
): ReplayOutcome => {
  const originals = sides.map((_, at) => RunId.of(`original_${at}`));
  const entries = sides.flatMap((side, at) =>
    SIDES[side].map((attempt: Attempt, repeat): EntryOutcome => ({
      position: at * 20 + repeat,
      original: originals[at],
      taskId: TaskId.of(`task_${at}`),
      repeat: repeat + 1,
      run: RunId.of(`${name}_run_${at}_${repeat}`),
      hasEnded: attempt.unfinished !== 'still running',
      ending: attempt.unfinished === 'still running' ? null : 'completed',
      concluded: attempt.unfinished === undefined,
      succeeded: attempt.passed,
      reasons: [],
      measures: null,
      verdict: attempt.met === null ? null : { value: attempt.met / CLAIMS },
      pair: null,
      secondJudging: null,
      judgeAgreed: null,
      claimShown: null,
      claimMarking: false,
      checks: null,
      recheck: null,
      checksFlipped: null,
      spent: ModelSpent.none(),
    })),
  );

  return ReplayOutcome.of({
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
    currency: BASE.currency,
    repeats: Math.max(...sides.map((side) => SIDES[side].length)),
    rubricVersion,
    runSubset: null,
    referenceReplayId: null,
    pairwiseReferenceId: null,
    originals,
    entries: lastFirst ? entries.reverse() : entries,
  });
};

// More than nine chances in ten.
const isClear = (candidate: Tally, baseline: Tally): boolean =>
  candidate.trials > 0 &&
  baseline.trials > 0 &&
  // Exactly 90% is noise, and the sum above is a little off.
  chanceOf(candidate, baseline) > 0.9 + 1e-6;

const passesOf = (attempts: readonly Attempt[]): Tally => ({
  successes: attempts.filter((each) => each.passed === true).length,
  trials: attempts.filter((each) => each.passed !== null).length,
});

const claimsOf = (attempts: readonly Attempt[]): Tally => {
  const met = attempts.flatMap((each) => (each.met === null ? [] : [each.met]));

  return {
    successes: met.reduce((sum, each) => sum + each / CLAIMS, 0),
    trials: met.length,
  };
};

oracleProperty({
  id: 'replays-regressions',
  law: {
    statement:
      'A task regressed when the candidate is worse at it than the baseline with more than nine chances in ten, by how many attempts passed, or by how many claims a judge of the same rubric found met. An attempt that nobody checked or judged counts for neither, so a side with none checked or judged is no worse and no better however many it tried, and none regressed while an attempt has still to conclude. Regressed tasks come first, then each in its place. Other tasks, and the order the attempts come in, change nothing.',
    authority:
      "replay-results.ts: REGRESSED_AT. replay-results.spec.ts: 'finds no regression in one attempt against one', 'takes one lower score against one as noise', 'compares no scores the two judged by other rubrics', 'calls nothing a regression that neither side could score'. replay-results.property.spec.ts, which this replaces: 'compares the same way whatever order the entries come in' and 'leaves the other tasks as they were when one more task is compared'.",
    limits:
      'Up to twelve attempts a side. That a better candidate, or a worse baseline, never makes a regression follows from the law above, on each pair of these sides. What else a comparison shows is in replays-task-comparisons.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-results.ts#taskComparisons',
    'src/contexts/replays/domain/services/replay-results.ts#clearlyWorse',
    'src/contexts/replays/domain/services/replay-results.ts#isScoredWorse',
    'src/contexts/replays/domain/services/replay-results.ts#tallyOf',
    'src/contexts/replays/domain/services/replay-results.ts#scoreTallyOf',
    'src/contexts/replays/domain/services/replay-results.ts#judgedIn',
    'src/contexts/replays/domain/services/replay-results.ts#repeatsByOriginal',
  ],
  histories: ALL.flatMap((candidate) =>
    ALL.flatMap((baseline) =>
      (
        [
          ['none', 'as they ran', 'the same'],
          ['none', 'the last first', 'another one'],
          ['a regression after it', 'the last first', 'the same'],
          ['an equal one before it', 'as they ran', 'the same'],
        ] as const
      ).map(([beside, order, rubrics]): History => ({
        task: { candidate, baseline },
        beside,
        order,
        rubrics,
      })),
    ),
  ),
  label: ({ task, beside, order, rubrics }) =>
    `${task.candidate}, against ${task.baseline}; beside it ${beside}; ${order}; rubric: ${rubrics}`,
  resolve: (history: History) => history,
  model: (history) => {
    const tasks = tasksOf(history).map(({ candidate, baseline }, at) => {
      const ours: readonly Attempt[] = SIDES[candidate];
      const theirs: readonly Attempt[] = SIDES[baseline];

      return {
        task: `task_${at}`,
        regressed:
          [...ours, ...theirs].every((each) => !each.unfinished) &&
          (isClear(passesOf(ours), passesOf(theirs)) ||
            (history.rubrics === 'the same' &&
              isClear(claimsOf(ours), claimsOf(theirs)))),
      };
    });

    return [
      ...tasks.filter((each) => each.regressed),
      ...tasks.filter((each) => !each.regressed),
    ];
  },
  driver: noting((history, observe) => {
    const tasks = tasksOf(history);

    observe(
      'tasks',
      taskComparisons(
        outcomeOf(
          tasks.map((each) => each.candidate),
          'candidate',
          RUBRIC,
          history.order === 'the last first',
        ),
        outcomeOf(
          tasks.map((each) => each.baseline),
          'baseline',
          history.rubrics === 'the same' ? RUBRIC : OTHER_RUBRIC,
          false,
        ),
      ).map(({ taskId, regressed }) => ({ task: taskId, regressed })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'tasks',
      'the clearly worse ones regressed',
      seen(observations, 'tasks'),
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
      law: 'the clearly worse ones regressed',
      history: { enumerated: 0 },
      corrupt: saying('tasks', []),
    },
  ],
});
