import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import { CHANGE_VERDICT_DAYS } from '@shared-kernel/domain/change-verdict-window';
import {
  halfWidthOf,
  smoothed,
} from '@shared-kernel/domain/services/confidence-sequence';

/** How long before and after a merged config change Spotlight compares how often the pattern came back: four weeks each, unless the runs after it decide sooner. */
export const CHANGE_VERDICT_WINDOW_MS = CHANGE_VERDICT_DAYS * DAY_MS;

/** A correction comes after its run: a run counts as corrected or not this long after it. */
export const CORRECTION_LAG_MS = 7 * DAY_MS;

/** How long after a merge Spotlight still watches a resolved pattern for its change being undone. */
export const CHANGE_FOLLOWED_FOR_MS = 90 * DAY_MS;

// Each direction of the verdict errs at most 5%: half on the looks while the window runs, half on the look at its end.
const SIGNIFICANT = 0.05;
const AT_END = SIGNIFICANT / 2;
// An early look bounds the rate before and the rate after, each at half its share.
const EACH_BOUND = (SIGNIFICANT - AT_END) / 2;

// The bound on the rate after is asymptotic, so no early verdict comes from fewer runs.
const EARLY_FROM_RUNS = 20;

// Fewer recurrences than this in both windows together say nothing about a change that did nothing.
const NO_EFFECT_FROM = 5;

export const CHANGE_VERDICT_KINDS = [
  'helped',
  'no-effect',
  'worse',
  'inconclusive',
  'not-exercised',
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
 * Spotlight's verdict on a merged config change, from the pattern's own signal in the window before the merge and since the station took the change, until the window after the merge ends.
 * - pValue: the one-sided p-value of the direction the verdict names (fewer recurrences per run after for helped or inconclusive, more for worse or no-effect); null when nothing was compared, or for an early verdict.
 * - before and after: null when the pattern has no count Spotlight can read back, as a usage pattern until its detectors count per run.
 * - afterDays: only on an early verdict, the whole days from the merge until it, though its runs count only from when the station took the change; absent, the whole window. Its after counts the runs it tested on.
 */
export interface ChangeVerdict {
  readonly kind: ChangeVerdictKind;
  readonly confidence: ChangeVerdictConfidence;
  readonly before: Recurrences | null;
  readonly after: Recurrences | null;
  readonly pValue: number | null;
  readonly at: Date;
  // What the verdict reads: Insights' outcome of the change at the station (station-outcome), for a change whose pattern Spotlight cannot count on each run; absent, the pattern's recurrences.
  // station-corrections: the station's corrected runs, as such a change was watched before Insights' outcome decided it; kept to read older verdicts.
  readonly counts?: 'station-corrections' | 'station-outcome';
  readonly afterDays?: number;
  // On a station-outcome verdict, what Insights measured, once it compared the runs.
  readonly measured?: StationMeasured;
  // Only on a verdict that compared nothing because of when the station took the change.
  // not-seen: Spotlight had not seen it take the change when the window after the merge ended. not-known: Spotlight did not keep which config the change proposed, so it cannot tell.
  readonly take?: 'not-seen' | 'not-known';
  // Only when the station took the change on a later day than it merged: after counts since then, and not since the merge.
  readonly sinceTake?: true;
}

/** What Insights measured of a merged change at the station: the measures that got worse (none when it was no worse), over how many runs before and after. */
interface StationMeasured {
  readonly worseOn: readonly string[];
  readonly runsBefore: number;
  readonly runsAfter: number;
}

/** The windows of runs an early look counts: before the merge, since the station took the change until a correction lag ago, and since a correction lag before it took it. */
export const earlyWindowsOf = (
  mergedAt: Date,
  since: Date,
  now: Date,
): readonly { readonly from: Date; readonly to: Date }[] => [
  {
    from: new Date(mergedAt.getTime() - CHANGE_VERDICT_WINDOW_MS),
    to: mergedAt,
  },
  {
    from: since,
    to: new Date(Math.max(since.getTime(), now.getTime() - CORRECTION_LAG_MS)),
  },
  { from: new Date(since.getTime() - CORRECTION_LAG_MS), to: now },
];

/** The recurrences since the station took the change while the window runs, and the runs they are read against. */
export interface RecurrencesSoFar {
  readonly count: number;
  // Runs since then that had the correction lag to be corrected.
  readonly settledRuns: number;
  // Runs since the correction lag before then, whose corrections may come after it.
  readonly reachingRuns: number;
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

/** Runs that showed the pattern, or its recurrences, several of which one run may add. */
export type RecurrenceBasis = 'runs' | 'recurrences';

// A per-run share is bounded by its runs, which the Poisson test ignores, so runs take Fisher's exact test.
const tailsOf = (
  before: Recurrences,
  after: Recurrences,
  basis: RecurrenceBasis,
): { readonly fewer: number; readonly more: number } => {
  const n = before.count + after.count;

  if (
    basis === 'recurrences' ||
    before.count > before.runs ||
    after.count > after.runs
  ) {
    const share = after.runs / (before.runs + after.runs);

    return {
      fewer: binomialAtMost(after.count, n, share),
      more: 1 - binomialAtMost(after.count - 1, n, share),
    };
  }

  const runs = before.runs + after.runs;
  const logFactorials = [0];

  for (let each = 1; each <= runs; each += 1) {
    logFactorials.push(logFactorials[each - 1] + Math.log(each));
  }

  const logChoose = (of: number, pick: number) =>
    logFactorials[of] - logFactorials[pick] - logFactorials[of - pick];
  const lowest = Math.max(0, n - before.runs);
  const highest = Math.min(n, after.runs);
  const logs = Array.from({ length: highest - lowest + 1 }, (_, at) => {
    const x = lowest + at;

    return (
      logChoose(n, x) +
      logChoose(runs - n, after.runs - x) -
      logChoose(runs, after.runs)
    );
  });
  const top = logs.reduce(
    (most, each) => Math.max(most, each),
    Number.NEGATIVE_INFINITY,
  );
  const total = logs.reduce((sum, each) => sum + Math.exp(each - top), 0);
  const tail = (from: number, to: number) =>
    Math.min(
      logs
        .slice(from - lowest, to - lowest + 1)
        .reduce((sum, each) => sum + Math.exp(each - top), 0) / total,
      1,
    );

  return {
    fewer: tail(lowest, after.count),
    more: tail(after.count, highest),
  };
};

// The exact (Clopper-Pearson) one-sided bounds on the rate behind count of runs, each erring at most alpha.
const rateBoundsOf = (
  { count, runs }: Recurrences,
  alpha: number,
): { readonly lower: number; readonly upper: number } => {
  const solved = (tooHigh: (rate: number) => boolean): number => {
    let low = 0;
    let high = 1;

    for (let step = 0; step < 60; step += 1) {
      const middle = (low + high) / 2;

      if (tooHigh(middle)) {
        high = middle;
      } else {
        low = middle;
      }
    }

    return (low + high) / 2;
  };

  return {
    lower:
      count === 0
        ? 0
        : solved((rate) => 1 - binomialAtMost(count - 1, runs, rate) > alpha),
    upper:
      count === runs
        ? 1
        : solved((rate) => binomialAtMost(count, runs, rate) < alpha),
  };
};

// The always-valid bounds on the rate per run since the station took the change, each side erring at most alpha.
const rateSequenceOf = (count: number, runs: number, alpha: number) => {
  const rate = count / runs;
  const smooth = smoothed(count, runs);
  const halfWidth = halfWidthOf(smooth * (1 - smooth), runs, alpha);

  return { lower: rate - halfWidth, upper: rate + halfWidth };
};

/**
 * An early look at a merged change while its window runs, per run, so that a decisive change is judged in days. Null until it is clear.
 * - helped: the rate after, at most, is below the rate before, at least. The rate after counts only runs old enough to have been corrected.
 * - worse: the rate after, at least, is above the rate before, at most. The rate after counts also the runs of the correction lag before the station took the change, whose corrections may come after it.
 * The rate before is a fixed sample with exact bounds; the rate after grows, with always-valid bounds, so it may be looked at on every sweep.
 * No effect needs the whole window.
 */
export const earlyChangeVerdictOf = (
  before: Recurrences | null,
  after: RecurrencesSoFar | null,
  mergedAt: Date,
  at: Date,
): ChangeVerdict | null => {
  // A pattern that came back more often than there were runs has no rate per run to bound.
  if (!before || !after || before.runs === 0 || before.count > before.runs) {
    return null;
  }

  const was = rateBoundsOf(before, EACH_BOUND);
  const verdict = (kind: 'helped' | 'worse', runs: number): ChangeVerdict => ({
    kind,
    confidence: 'medium',
    before,
    after: { count: after.count, runs },
    pValue: null,
    at,
    afterDays: Math.max(
      1,
      Math.floor((at.getTime() - mergedAt.getTime()) / DAY_MS),
    ),
  });

  if (
    after.settledRuns >= EARLY_FROM_RUNS &&
    after.count <= after.settledRuns &&
    rateSequenceOf(after.count, after.settledRuns, EACH_BOUND).upper < was.lower
  ) {
    return verdict('helped', after.settledRuns);
  }
  if (
    after.reachingRuns >= EARLY_FROM_RUNS &&
    after.count <= after.reachingRuns &&
    rateSequenceOf(after.count, after.reachingRuns, EACH_BOUND).lower >
      was.upper
  ) {
    return verdict('worse', after.reachingRuns);
  }

  return null;
};

/**
 * At the window end, compares the rates per run before and after a merged change with an exact test conditional on both counts: Fisher's when it counts runs, the binomial test for two Poisson rates when it counts recurrences.
 * Its share of the error rate is what the early looks left.
 * - helped: significantly fewer after; worse: significantly more.
 * - no-effect: the rate after is no lower than before, over enough recurrences to tell.
 * - inconclusive: lower but not significantly, or no runs before or recurrences to compare.
 * - not-exercised: no run at the station after the change, so nothing tried it.
 */
export const changeVerdictOf = (
  before: Recurrences | null,
  after: Recurrences | null,
  at: Date,
  basis: RecurrenceBasis,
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

  if (after.runs === 0) {
    return {
      kind: 'not-exercised',
      confidence: 'low',
      before,
      after,
      pValue: null,
      at,
    };
  }

  const n = before.count + after.count;

  if (before.runs === 0 || n === 0) {
    return {
      kind: 'inconclusive',
      confidence: 'low',
      before,
      after,
      pValue: null,
      at,
    };
  }

  const { fewer, more } = tailsOf(before, after, basis);
  const verdict = (
    kind: ChangeVerdictKind,
    confidence: ChangeVerdictConfidence,
    pValue: number,
  ): ChangeVerdict => ({ kind, confidence, before, after, pValue, at });

  if (fewer < AT_END) {
    return verdict('helped', 'medium', fewer);
  }
  if (more < AT_END) {
    return verdict('worse', 'medium', more);
  }

  return n >= NO_EFFECT_FROM &&
    after.count / after.runs >= before.count / before.runs
    ? verdict('no-effect', 'medium', more)
    : verdict('inconclusive', 'low', fewer);
};

/** The verdict on a merged change of which Spotlight did not see, or cannot tell, when the station took it: nothing was compared, so it says neither that the change helped nor that it failed. */
export const untakenVerdictOf = (
  take: NonNullable<ChangeVerdict['take']>,
  at: Date,
  watchesHarm: boolean,
): ChangeVerdict => ({
  kind: take === 'not-seen' ? 'not-exercised' : 'unmeasured',
  confidence: 'low',
  before: null,
  after: null,
  pValue: null,
  at,
  ...(watchesHarm ? { counts: 'station-outcome' } : {}),
  take,
});

/** What such a verdict tells the team; null for one that compared the change. */
export const untakenWords = (verdict: ChangeVerdict): string | null => {
  switch (verdict.take) {
    case 'not-seen':
      return `Not exercised: Spotlight had not seen the station take the change ${CHANGE_VERDICT_DAYS} days after it merged, so ${verdict.counts === undefined ? 'it could not tell whether it helped' : 'the harm watch checked nothing'}.`;
    case 'not-known':
      return 'Unmeasured: Spotlight cannot tell when the station took this change, so it could not compare before and after it.';
    case undefined:
      return null;
  }
};

/** One measure Insights compared for a merged change at the station: whether it got worse, over how many runs before and after. */
interface ComparedMeasure {
  readonly measure: string;
  readonly worse: boolean;
  readonly runsBefore: number;
  readonly runsAfter: number;
}

/** Insights' outcome of a merged change at the station (change-outcome): unseen (no run took the change yet, or Insights has not linked it), still measuring the runs since one took it, ended without a comparison (another change replaced it, or no measure could be compared; Insights measures it no further), or measured, with each measure it compared. */
export type StationOutcome =
  | { readonly kind: 'unseen' | 'measuring' | 'uncompared' }
  | {
      readonly kind: 'measured';
      readonly measures: readonly ComparedMeasure[];
    };

/**
 * The measures of Insights' outcome that mean harm for a revert: a person had to follow the run up, or sent it back or held it, as a correction faults a run.
 * Run time, cost and asking a person move with load and with the work itself, so a worse verdict on them alone suggests no revert.
 */
const HARM_MEASURES: readonly string[] = [
  'follow-ups-per-run',
  'sent-back-or-held-rate',
];

/**
 * A merged change whose pattern Spotlight cannot count on each run, as one that removed a skill no run used, is watched for harm on Insights' outcome of the change at the station.
 * Spotlight judges no harm of its own: worse when Insights measured the station worse on a harm measure, inconclusive when it measured them no worse (it names what it measured) or compared none, or ended without a comparison, as nothing more will come.
 * While Insights saw no run take the change or still measures, null until the watch ends: then inconclusive when it measures, and when it saw none, by whether a run came at the station since.
 * Only worse says something: no harm is no evidence the change helped.
 */
export const harmVerdictOf = (
  outcome: StationOutcome,
  at: Date,
  watch: { readonly ended: boolean; readonly ranAfter: boolean },
): ChangeVerdict | null => {
  const verdict = (
    kind: 'worse' | 'inconclusive' | 'not-exercised',
    measured?: StationMeasured,
  ): ChangeVerdict => ({
    kind,
    confidence: kind === 'worse' ? 'medium' : 'low',
    before: null,
    after: null,
    pValue: null,
    at,
    counts: 'station-outcome',
    ...(measured ? { measured } : {}),
  });

  switch (outcome.kind) {
    case 'measured': {
      const compared = outcome.measures.filter((each) =>
        HARM_MEASURES.includes(each.measure),
      );

      if (compared.length === 0) {
        return verdict('inconclusive');
      }

      const worse = compared.filter((each) => each.worse);
      // The runs of the measures it names: the worse ones, else every harm measure compared.
      const read = worse.length > 0 ? worse : compared;

      return verdict(worse.length > 0 ? 'worse' : 'inconclusive', {
        worseOn: worse.map((each) => each.measure),
        runsBefore: Math.min(...read.map((each) => each.runsBefore)),
        runsAfter: Math.min(...read.map((each) => each.runsAfter)),
      });
    }
    case 'uncompared':
      return verdict('inconclusive');
    case 'measuring':
      return watch.ended ? verdict('inconclusive') : null;
    case 'unseen':
      if (!watch.ended) {
        return null;
      }

      return verdict(watch.ranAfter ? 'inconclusive' : 'not-exercised');
  }
};

export const CHANGE_OUTCOMES = [
  ...CHANGE_VERDICT_KINDS,
  'harm',
  'no-harm',
] as const;

export type ChangeOutcome = (typeof CHANGE_OUTCOMES)[number];

/** What an ended verdict found. A harm watch finds harm or none, given something to compare with; it never says the change helped. */
export const changeOutcomeOf = (verdict: ChangeVerdict): ChangeOutcome => {
  if (verdict.counts === 'station-outcome') {
    if (verdict.kind === 'worse') {
      return 'harm';
    }

    return verdict.kind === 'inconclusive' && verdict.measured
      ? 'no-harm'
      : verdict.kind;
  }
  if (
    verdict.counts !== 'station-corrections' ||
    verdict.kind === 'not-exercised' ||
    verdict.before?.runs === 0
  ) {
    return verdict.kind;
  }

  return verdict.kind === 'worse' ? 'harm' : 'no-harm';
};
