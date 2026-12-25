// What Spotlight says of a merged config change before its four weeks are over.
//
//   on 28 of 28 runs before, on 0 of 60 after   // → it helped
//   on 28 of 28 runs before, on 0 of 19 after   // → nothing yet: too few runs
//   on 1 of 60 runs before, on 60 of 60 after   // → it got worse
//   on 5 of 28 runs before, on 5 of 60 after    // → nothing yet
import {
  earlyChangeVerdictOf,
  type Recurrences,
  type RecurrencesSoFar,
} from '@maintenance/domain/services/config-change-verdict';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- How often the pattern came back so far ----

const countsUpTo = (runs: number): readonly number[] => [
  ...new Set([0, 1, 4, Math.floor(runs / 2), runs, runs + 1]),
];

const BEFORE: readonly Recurrences[] = [0, 9, 28, 60].flatMap((runs) =>
  countsUpTo(runs).map((count) => ({ count, runs })),
);

// The runs that a correction since the change can come from are more than those that had the time to be corrected.
const SO_FAR: readonly RecurrencesSoFar[] = [0, 19, 20, 35, 60, 200].flatMap(
  (settledRuns) =>
    [0, 1, 12].flatMap((more) =>
      [
        ...new Set([
          ...countsUpTo(settledRuns),
          ...countsUpTo(settledRuns + more),
        ]),
      ].map((count) => ({
        count,
        settledRuns,
        reachingRuns: settledRuns + more,
      })),
    ),
);

interface History {
  readonly before: Recurrences | null;
  readonly after: RecurrencesSoFar | null;
  readonly hours: number;
}

const HISTORIES: readonly History[] = [
  { before: null, after: SO_FAR[0], hours: 72 },
  { before: BEFORE[0], after: null, hours: 72 },
  ...[5, 49, 311].flatMap((hours) =>
    BEFORE.flatMap((before) =>
      SO_FAR.map((after) => ({ before, after, hours })),
    ),
  ),
];

// ---- The model ----

// Half of one time in forty for each of the two rates that a look compares.
const BOUND = 1 / 80;

// How likely are that many or more of these runs, when each shows the pattern this often?
const atLeast = (count: number, runs: number, rate: number): number => {
  let ways = 1;
  let sum = 0;

  for (let each = 0; each <= runs; each += 1) {
    if (each >= count) {
      sum += ways * rate ** each * (1 - rate) ** (runs - each);
    }
    ways = (ways * (runs - each)) / (each + 1);
  }

  return sum;
};

// How far the rate of these runs may be from the true one at any look, by the time-uniform central limit theory of Waudby-Smith and others, as confidence-sequence.ts uses it. That it is narrowest at 200 runs, and counts one run with and one without the pattern more before it takes the spread, is the code's own choice.
const doubtOf = (count: number, runs: number): number => {
  const rate = (count + 1) / (runs + 2);
  const surprise = 2 * Math.log(1 / BOUND);
  const tuned = (surprise + Math.log(surprise + 1)) / 200;
  const grown = 1 + tuned * runs * rate * (1 - rate);

  return (
    Math.sqrt((2 * grown * (Math.log(grown) / 2 + surprise / 2)) / tuned) / runs
  );
};

interface Early {
  readonly kind: 'helped' | 'worse';
  readonly confidence: 'medium';
  readonly before: Recurrences;
  readonly after: Recurrences;
  readonly pValue: null;
  readonly afterDays: number;
}

const expectedOf = ({ before, after, hours }: History): Early | null => {
  if (!before || !after || before.runs === 0 || before.count > before.runs) {
    return null;
  }

  const saying = (kind: Early['kind'], runs: number): Early => ({
    kind,
    confidence: 'medium',
    before,
    after: { count: after.count, runs },
    pValue: null,
    afterDays: Math.max(1, Math.floor(hours / 24)),
  });
  const enough = (runs: number) => runs >= 20 && after.count <= runs;

  if (enough(after.settledRuns)) {
    const most =
      after.count / after.settledRuns + doubtOf(after.count, after.settledRuns);

    // Even at the highest rate the runs after allow, the runs before would hardly have shown it so often.
    if (most < 1 && atLeast(before.count, before.runs, most) < BOUND) {
      return saying('helped', after.settledRuns);
    }
  }
  if (enough(after.reachingRuns)) {
    const least =
      after.count / after.reachingRuns -
      doubtOf(after.count, after.reachingRuns);

    // Even at the lowest rate the runs after allow, the runs before would hardly have shown it so seldom.
    if (
      least > 0 &&
      1 - atLeast(before.count + 1, before.runs, least) < BOUND
    ) {
      return saying('worse', after.reachingRuns);
    }
  }

  return null;
};

// ---- The law ----

const MERGED_AT = new Date('2026-12-01T10:00:00.000Z');

const HOUR_MS = 3_600_000;

oracleProperty({
  id: 'maintenance-early-verdicts',
  law: {
    statement:
      'Before the four weeks after a merged config change are over, Spotlight says that it helped, or made its pattern worse, only once at least 20 runs since tell. It helped when the highest rate that the runs after allow is still below the lowest that the runs before allow, and it is worse the other way round; each of the two bounds is wrong at most one time in eighty. For helped it counts only the runs that had the time to be corrected, for worse also those that a correction since the change can come from. In every other case it says nothing yet, also when there is no count, no run before, or a pattern seen more often than there were runs.',
    authority:
      "earlyChangeVerdictOf: 'The rate before is a fixed sample with exact bounds; the rate after grows, with always-valid bounds, so it may be looked at on every sweep'. config-change-verdict.spec.ts: 'says helped as soon as a pattern on every run before is gone from enough runs after', 'waits on few runs after, or on a drop the runs cannot yet tell from noise', 'counts only runs old enough to have been corrected towards helped', 'counts the runs a correction since the merge can come from towards worse', 'bounds nothing for a pattern seen more often than there were runs, or with no runs before' and 'reads a run as a day at least'. confidence-sequence.ts: 'Always-valid confidence sequences (Waudby-Smith et al., time-uniform central limit theory)'. That the bounds are narrowest at 200 runs and the rate is smoothed by one run of each kind is the code’s own.",
    limits:
      'One look, at most 60 runs before and 212 after. That all looks together are wrong as seldom as said is in config-change-verdict.spec.ts: this law checks each look against the published formula. Counts that lie on a bound to the last digit are not among the histories.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#earlyChangeVerdictOf',
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#rateBoundsOf',
    'src/contexts/maintenance/domain/services/config-change-verdict.ts#rateSequenceOf',
    'src/shared-kernel/domain/services/confidence-sequence.ts#halfWidthOf',
    'src/shared-kernel/domain/services/confidence-sequence.ts#smoothed',
  ],
  histories: HISTORIES,
  label: ({ before, after, hours }) =>
    `${before ? `${before.count} on ${before.runs} runs` : 'not known'} before, ${after ? `${after.count} on ${after.settledRuns} of ${after.reachingRuns} runs` : 'not known'} after ${hours} hours`,
  model: expectedOf,
  driver: noting(({ before, after, hours }, observe) => {
    const verdict = earlyChangeVerdictOf(
      before,
      after,
      MERGED_AT,
      new Date(MERGED_AT.getTime() + hours * HOUR_MS),
    );

    if (verdict) {
      const { at, ...said } = verdict;

      observe('said', said);
      observe('hours', (at.getTime() - MERGED_AT.getTime()) / HOUR_MS);
    } else {
      observe('said', null);
      observe('hours', null);
    }
  }),
  check: ({ hours }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'only what the runs so far tell',
      seen(observations, 'said'),
      expected,
    ) ??
    differs(
      'hours',
      'when it was said',
      seen(observations, 'hours'),
      expected ? hours : null,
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
      name: 'it speaks without counts',
      law: 'only what the runs so far tell',
      history: { enumerated: 0 },
      corrupt: saying('said', 'helped'),
    },
  ],
});
