import { RUN_SIZES, type RunSize } from '@insights/domain/services/run-size';
import {
  CHANGE_MEASURES,
  type ChangeMeasure,
  type ChangeVerdict,
  type ClosedWindow,
  type OutcomeBaseline,
  type UncomparedCause,
} from '@insights/domain/value-objects/change-measure';
import type { Money } from '@insights/domain/value-objects/run-usage.vo';
import {
  type BootstrapInterval,
  bootstrapIntervalOf,
  type Samples,
} from '@shared-kernel/domain/services/bootstrap';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const OUTCOME_WINDOW_RUNS = 10;

export const BASELINE_RUNS = 30;

export interface MeasuredRun {
  readonly runId: RunId;
  readonly beganAt: Date;
  readonly size: RunSize | null;
  readonly followUps: number;
  readonly sentBackOrHeld: boolean;
  readonly succeeded: boolean;
  readonly cost: Money | null;
  readonly asked: boolean;
  readonly runTimeMs: number;
}

export interface MeasureOutcome {
  readonly measure: ChangeMeasure;
  readonly before: number | null;
  readonly after: number | null;
  readonly difference: BootstrapInterval | null;
  readonly verdict: ChangeVerdict | null;
  readonly uncompared: UncomparedCause | null;
  readonly currency: string | null;
  readonly runsBefore: number;
  readonly runsAfter: number;
  readonly likeWithLike: boolean;
}

interface Stratum {
  readonly before: readonly MeasuredRun[];
  readonly after: readonly MeasuredRun[];
}

interface Comparison {
  readonly strata: readonly Stratum[];
  readonly likeWithLike: boolean;
}

interface Part {
  readonly numerator: number;
  readonly denominator: number;
}

type Reader = (run: MeasuredRun) => Part;

const READERS: Readonly<Record<ChangeMeasure, Reader>> = {
  'follow-ups-per-run': (run) => ({ numerator: run.followUps, denominator: 1 }),
  'sent-back-or-held-rate': (run) => ({
    numerator: run.sentBackOrHeld ? 1 : 0,
    denominator: 1,
  }),
  'cost-per-successful-run': (run) => ({
    numerator: run.cost?.amount ?? 0,
    denominator: run.succeeded ? 1 : 0,
  }),
  'asked-a-person-rate': (run) => ({
    numerator: run.asked ? 1 : 0,
    denominator: 1,
  }),
  'run-time': (run) => ({ numerator: run.runTimeMs, denominator: 1 }),
};

const sizedStrataOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
): readonly Stratum[] | null => {
  const sizes = (runs: readonly MeasuredRun[]) => runs.map((each) => each.size);

  if ([...sizes(before), ...sizes(after)].some((size) => size === null)) {
    return null;
  }

  const strata = RUN_SIZES.flatMap((size) => {
    const ofSize = (runs: readonly MeasuredRun[]) =>
      runs.filter((each) => each.size === size);
    const stratum = { before: ofSize(before), after: ofSize(after) };

    return stratum.after.length === 0 ? [] : [stratum];
  });

  return strata.length > 0 && strata.every((each) => each.before.length > 0)
    ? strata
    : null;
};

const comparisonOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
): Comparison => {
  const sized = sizedStrataOf(before, after);

  return sized
    ? { strata: sized, likeWithLike: true }
    : { strata: [{ before, after }], likeWithLike: false };
};

const sideOf = (
  samples: Samples<MeasuredRun>,
  shares: readonly number[],
  read: Reader,
): number | null => {
  let numerator = 0;
  let denominator = 0;

  samples.forEach((sample, at) => {
    const share = shares[at] ?? 0;
    const sum = sample.map(read).reduce(
      (total, part) => ({
        numerator: total.numerator + part.numerator,
        denominator: total.denominator + part.denominator,
      }),
      { numerator: 0, denominator: 0 },
    );

    numerator += (share * sum.numerator) / sample.length;
    denominator += (share * sum.denominator) / sample.length;
  });

  return denominator > 0 ? numerator / denominator : null;
};

// Without runs after the change there is one stratum, so what came before still shows.
const sharesOf = (strata: readonly Stratum[]): readonly number[] => {
  const runs = strata.reduce((sum, each) => sum + each.after.length, 0);

  return strata.map((each) => (runs === 0 ? 1 : each.after.length / runs));
};

const sidesOf = (samples: Samples<MeasuredRun>) => ({
  before: samples.filter((_, at) => at % 2 === 0),
  after: samples.filter((_, at) => at % 2 === 1),
});

const ROUNDING = 1e-9;

const verdictOf = (
  difference: BootstrapInterval | null,
): ChangeVerdict | null => {
  if (difference === null) {
    return null;
  }
  if (difference.high < -ROUNDING) {
    return 'better';
  }

  return difference.low > ROUNDING ? 'worse' : 'no-clear-difference';
};

interface ComparedCounts {
  readonly runsBefore: number;
  readonly runsAfter: number;
  readonly mixedCurrencies: boolean;
}

const causeOfNoComparison = (counts: ComparedCounts): UncomparedCause => {
  if (counts.mixedCurrencies) {
    return 'mixed-currencies';
  }
  if (counts.runsBefore < OUTCOME_WINDOW_RUNS) {
    return 'few-runs-before';
  }

  return counts.runsAfter < OUTCOME_WINDOW_RUNS
    ? 'few-runs-after'
    : 'no-successful-run';
};

export const causeOfOlderOutcome = (
  window: ClosedWindow,
  measure: Pick<MeasureOutcome, 'verdict' | 'runsBefore' | 'runsAfter'>,
): UncomparedCause | null => {
  if (measure.verdict !== null) {
    return null;
  }

  if (window === 'superseded') {
    return 'superseded';
  }

  const cause = causeOfNoComparison({ ...measure, mixedCurrencies: false });

  return cause === 'no-successful-run' ? null : cause;
};

const currenciesOf = (runs: readonly MeasuredRun[]): ReadonlySet<string> =>
  new Set(runs.flatMap((each) => (each.cost ? [each.cost.currency] : [])));

const measuredFor = (
  measure: ChangeMeasure,
  runs: readonly MeasuredRun[],
): readonly MeasuredRun[] =>
  measure === 'cost-per-successful-run'
    ? runs.filter((each) => each.cost !== null)
    : runs;

const outcomeOf = (
  measure: ChangeMeasure,
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
  seed: string,
): MeasureOutcome => {
  const priced = measure === 'cost-per-successful-run';
  const currencies = currenciesOf([...before, ...after]);
  const oneCurrency = !priced || currencies.size <= 1;
  const counted = {
    before: oneCurrency ? measuredFor(measure, before) : [],
    after: oneCurrency ? measuredFor(measure, after) : [],
  };
  const { strata, likeWithLike } = comparisonOf(counted.before, counted.after);
  const shares = sharesOf(strata);
  const samples = strata.flatMap((each) => [each.before, each.after]);
  const read = READERS[measure];
  const valueOf = (side: Samples<MeasuredRun>): number | null =>
    side.every((sample) => sample.length > 0)
      ? sideOf(side, shares, read)
      : null;
  const given = sidesOf(samples);
  const runsIn = (side: Samples<MeasuredRun>): number =>
    side.reduce((sum, sample) => sum + sample.length, 0);
  const used = { before: runsIn(given.before), after: runsIn(given.after) };
  const enough =
    used.before >= OUTCOME_WINDOW_RUNS && used.after >= OUTCOME_WINDOW_RUNS;
  const difference = enough
    ? bootstrapIntervalOf(
        samples,
        (drawn) => {
          const { before: was, after: now } = sidesOf(drawn);
          const one = sideOf(was, shares, read);
          const other = sideOf(now, shares, read);

          return one === null || other === null ? null : other - one;
        },
        `${seed}:${measure}`,
      )
    : null;

  return {
    measure,
    before: valueOf(given.before),
    after: valueOf(given.after),
    difference,
    verdict: verdictOf(difference),
    uncompared:
      difference === null
        ? causeOfNoComparison({
            runsBefore: used.before,
            runsAfter: used.after,
            mixedCurrencies: !oneCurrency,
          })
        : null,
    currency: priced && oneCurrency ? ([...currencies][0] ?? null) : null,
    runsBefore: used.before,
    runsAfter: used.after,
    likeWithLike,
  };
};

export const measureOutcomesOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
  seed: string,
): readonly MeasureOutcome[] =>
  CHANGE_MEASURES.map((measure) => outcomeOf(measure, before, after, seed));

export const partialOutcomesOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
  seed: string,
): readonly MeasureOutcome[] =>
  measureOutcomesOf(before, after, seed).map((each) => ({
    ...each,
    difference: null,
    verdict: null,
    uncompared: 'superseded',
  }));

export interface OutcomeBaselineRuns {
  readonly baseline: OutcomeBaseline;
  readonly runs: readonly MeasuredRun[];
}

const comparableRunsOf = (
  before: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
): number =>
  comparisonOf(before, after).strata.reduce(
    (sum, each) => sum + each.before.length,
    0,
  );

export const baselineRunsOf = (
  previous: readonly MeasuredRun[],
  restored: readonly MeasuredRun[],
  after: readonly MeasuredRun[],
): OutcomeBaselineRuns =>
  comparableRunsOf(previous, after) < OUTCOME_WINDOW_RUNS &&
  comparableRunsOf(restored, after) >= OUTCOME_WINDOW_RUNS
    ? { baseline: 'restored-config', runs: restored }
    : { baseline: 'previous-config', runs: previous };

export interface WindowRun {
  readonly runId: RunId;
  readonly beganAt: Date;
  readonly measured: MeasuredRun | null;
  readonly waitsUntil: Date | null;
}

export interface OutcomeWindowRuns {
  readonly measured: readonly MeasuredRun[];
  readonly full: boolean;
  readonly settled: boolean;
  readonly waitsUntil: Date | null;
}

export const windowRunsOf = (
  inStartOrder: readonly WindowRun[],
): OutcomeWindowRuns => {
  const measured: MeasuredRun[] = [];
  let waitsUntil: Date | null = null;

  for (const run of inStartOrder) {
    if (measured.length === OUTCOME_WINDOW_RUNS) {
      break;
    }
    if (run.measured) {
      measured.push(run.measured);
    } else if (
      run.waitsUntil !== null &&
      (waitsUntil === null || run.waitsUntil < waitsUntil)
    ) {
      waitsUntil = run.waitsUntil;
    }
  }

  const settled = waitsUntil === null;

  return {
    measured,
    full: settled && measured.length === OUTCOME_WINDOW_RUNS,
    settled,
    waitsUntil,
  };
};
