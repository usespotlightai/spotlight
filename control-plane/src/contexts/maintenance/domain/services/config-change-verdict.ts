import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';

/** How long before and after a merged config change Spotlight compares how often the pattern came back: four weeks each. */
export const CHANGE_VERDICT_WINDOW_MS = 28 * DAY_MS;

/** How long after a merge Spotlight still watches a resolved pattern for its change being undone. */
export const CHANGE_FOLLOWED_FOR_MS = 90 * DAY_MS;

const SIGNIFICANT = 0.05;

// Fewer recurrences than this in both windows together say nothing about a change that did nothing.
const NO_EFFECT_FROM = 5;

export const CHANGE_VERDICT_KINDS = [
  'helped',
  'no-effect',
  'worse',
  'inconclusive',
  'unmeasured',
] as const;

type ChangeVerdictKind = (typeof CHANGE_VERDICT_KINDS)[number];

/** A before/after comparison is confounded by whatever else changed, so it is at most medium; only a canary can give high. */
export type ChangeVerdictConfidence = 'low' | 'medium';

/** How often the pattern was seen in a window, and how many runs its station had then. */
export interface Recurrences {
  readonly count: number;
  readonly runs: number;
}

/**
 * Spotlight's verdict on a merged config change, from the pattern's own signal in the window before the merge and the window after.
 * - pValue: the one-sided p-value of the direction the verdict names (fewer recurrences per run after for helped or inconclusive, more for worse or no-effect); null when nothing was compared.
 * - before and after: null when the pattern has no count Spotlight can read back, as a usage pattern until its detectors count per run.
 */
export interface ChangeVerdict {
  readonly kind: ChangeVerdictKind;
  readonly confidence: ChangeVerdictConfidence;
  readonly before: Recurrences | null;
  readonly after: Recurrences | null;
  readonly pValue: number | null;
  readonly at: Date;
  // What before and after count: the station's corrections, for a change that only removed unused skills; absent, the pattern's recurrences.
  readonly counts?: 'station-corrections';
}

// P(X <= k) for X ~ Binomial(n, p), summed in logs so that no term underflows.
const binomialAtMost = (k: number, n: number, p: number): number => {
  if (k < 0) {
    return 0;
  }
  if (k >= n) {
    return 1;
  }

  const logs = [n * Math.log1p(-p)];
  const odds = Math.log(p) - Math.log1p(-p);

  for (let each = 0; each < k; each += 1) {
    logs.push(logs[each] + Math.log((n - each) / (each + 1)) + odds);
  }

  const top = Math.max(...logs);

  return Math.min(
    Math.exp(top) * logs.reduce((sum, each) => sum + Math.exp(each - top), 0),
    1,
  );
};

/**
 * Compares the recurrence rates per run before and after a merged change with the conditional (binomial) test for two Poisson rates: given all recurrences, those after the merge follow Binomial(n, share of runs after) when the change did nothing.
 * - helped: significantly fewer after; worse: significantly more.
 * - no-effect: the rate after is no lower than before, over enough recurrences to tell.
 * - inconclusive: lower but not significantly, or no runs or recurrences to compare.
 */
export const changeVerdictOf = (
  before: Recurrences | null,
  after: Recurrences | null,
  at: Date,
): ChangeVerdict => {
  if (!before || !after) {
    return {
      kind: 'unmeasured',
      confidence: 'low',
      before,
      after,
      pValue: null,
      at,
    };
  }

  const n = before.count + after.count;

  if (before.runs === 0 || after.runs === 0 || n === 0) {
    return {
      kind: 'inconclusive',
      confidence: 'low',
      before,
      after,
      pValue: null,
      at,
    };
  }

  const share = after.runs / (before.runs + after.runs);
  const fewer = binomialAtMost(after.count, n, share);
  const more = 1 - binomialAtMost(after.count - 1, n, share);
  const verdict = (
    kind: ChangeVerdictKind,
    confidence: ChangeVerdictConfidence,
    pValue: number,
  ): ChangeVerdict => ({ kind, confidence, before, after, pValue, at });

  if (fewer < SIGNIFICANT) {
    return verdict('helped', 'medium', fewer);
  }
  if (more < SIGNIFICANT) {
    return verdict('worse', 'medium', more);
  }

  return n >= NO_EFFECT_FROM &&
    after.count / after.runs >= before.count / before.runs
    ? verdict('no-effect', 'medium', more)
    : verdict('inconclusive', 'low', fewer);
};

/**
 * A change merged without a canary that only removed skills no run used cannot make its pattern recur, so Spotlight compares how often the station's runs were corrected before and after it.
 * Only worse says something: a drop in corrections is no evidence the removal helped.
 */
export const stationHarmOf = (
  before: Recurrences,
  after: Recurrences,
  at: Date,
): ChangeVerdict => {
  const verdict = changeVerdictOf(before, after, at);

  return verdict.kind === 'worse'
    ? { ...verdict, counts: 'station-corrections' }
    : {
        kind: 'inconclusive',
        confidence: 'low',
        before,
        after,
        pValue: null,
        at,
        counts: 'station-corrections',
      };
};
