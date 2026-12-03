// The live comparison of a canary: a station's live config against the approved config it runs on a task-hash share of its tasks.
// Each guard is a per-run rate, worse when higher. The variant must not be worse than live by the pre-registered margin.
// The test is an always-valid confidence sequence (Waudby-Smith et al., time-uniform central limit theory) on the
// difference of the arms' rates, so the canary may be read after every run and stop as soon as it is clear.

const CANARY_ARMS = ['live', 'variant'] as const;

export type CanaryArm = (typeof CANARY_ARMS)[number];

export const CANARY_GUARDS = [
  'sent-back-or-held',
  'check-failed',
  'pattern',
] as const;

type CanaryGuard = (typeof CANARY_GUARDS)[number];

export type PatternSource = 'signal' | 'corrections';

// One run ordered while the canary ran, once its outcome is known. A null guard was not read for the run.
export interface CanaryRun {
  readonly runId: string;
  readonly arm: CanaryArm;
  readonly settled: boolean;
  readonly sentBackOrHeld: boolean;
  readonly checkFailed: boolean;
  readonly pattern: boolean | null;
  readonly cost: number | null;
}

export interface CanaryTerms {
  readonly margin: number;
  readonly alpha: number;
  // Extra spend of the variant arm over what live would have cost for its runs.
  readonly ceiling: number;
}

interface ArmTally {
  readonly runs: number;
  readonly settled: number;
  // Runs whose cost is known, and what they cost.
  readonly costed: number;
  readonly spent: number;
}

export interface GuardReading {
  readonly guard: CanaryGuard;
  readonly live: { readonly count: number; readonly of: number };
  readonly variant: { readonly count: number; readonly of: number };
  // Variant rate minus live rate, and the always-valid bounds around it.
  readonly difference: number;
  readonly lower: number;
  readonly upper: number;
}

export type CanaryDecision =
  | { readonly kind: 'continue' }
  | { readonly kind: 'pass' }
  | { readonly kind: 'fail'; readonly on: CanaryGuard | 'cost' };

export interface CanaryReading {
  readonly live: ArmTally;
  readonly variant: ArmTally;
  // What the variant's runs cost over as many live runs: the estimate, and the least it can be at the canary's error rate.
  readonly extraCost: number;
  readonly extraCostAtLeast: number;
  readonly guards: readonly GuardReading[];
  readonly patternFrom: PatternSource | null;
  readonly decision: CanaryDecision;
}

// Neither arm decides anything before it has this many settled runs, and this many with a known cost for the cost ceiling.
export const CANARY_LEAST_SETTLED = 20;

// A run settles once a person labelled it, its task moved on, or the label wait ran out, so an arm that settles more slowly is read on fewer of its runs. Nothing is decided until most runs of each arm settled.
const LEAST_SETTLED_SHARE = 0.8;

// The run count the confidence sequence is tightest at.
const TIGHTEST_AT = 200;

const guarded = (run: CanaryRun, guard: CanaryGuard): boolean | null => {
  switch (guard) {
    case 'sent-back-or-held':
      return run.sentBackOrHeld;
    case 'check-failed':
      return run.checkFailed;
    case 'pattern':
      return run.pattern;
  }
};

const tallyOf = (runs: readonly CanaryRun[], arm: CanaryArm): ArmTally => {
  const on = runs.filter((each) => each.arm === arm);
  const costed = on.flatMap((each) => (each.cost === null ? [] : [each.cost]));

  return {
    runs: on.length,
    settled: on.filter((each) => each.settled).length,
    costed: costed.length,
    spent: costed.reduce((sum, each) => sum + each, 0),
  };
};

// The half-width of the (1 - alpha) asymptotic confidence sequence for a mean of t terms of this variance, valid at every t at once.
export const halfWidthOf = (
  variance: number,
  t: number,
  alpha: number,
): number => {
  if (t === 0) {
    return Number.POSITIVE_INFINITY;
  }

  const rhoSquared =
    (-2 * Math.log(alpha) + Math.log(-2 * Math.log(alpha) + 1)) / TIGHTEST_AT;
  const spread = t * variance * rhoSquared + 1;

  return Math.sqrt(
    ((2 * spread) / (t * t * rhoSquared)) * Math.log(Math.sqrt(spread) / alpha),
  );
};

// A rate that has seen no event, or only events, is not known to be 0 or 1: add one of each before taking its spread.
const smoothed = (count: number, of: number): number => (count + 1) / (of + 2);

const guardReadingOf = (
  runs: readonly CanaryRun[],
  guard: CanaryGuard,
  alpha: number,
): GuardReading | null => {
  const read = runs.flatMap((run) => {
    const value = run.settled ? guarded(run, guard) : null;

    return value === null ? [] : [{ arm: run.arm, value }];
  });
  const countOf = (arm: CanaryArm) => {
    const on = read.filter((each) => each.arm === arm);

    return { count: on.filter((each) => each.value).length, of: on.length };
  };
  const live = countOf('live');
  const variant = countOf('variant');

  if (live.of === 0 || variant.of === 0) {
    return null;
  }

  // Each run's inverse-propensity term, with the arms' share of the runs read, averages to the variant rate minus the live rate.
  const t = live.of + variant.of;
  const share = variant.of / t;
  const difference = variant.count / variant.of - live.count / live.of;
  const variantRate = smoothed(variant.count, variant.of);
  const liveRate = smoothed(live.count, live.of);
  const variance =
    (variantRate * (1 - variantRate)) / share +
    (liveRate * (1 - liveRate)) / (1 - share);
  const halfWidth = halfWidthOf(variance, t, alpha);

  return {
    guard,
    live,
    variant,
    difference,
    lower: difference - halfWidth,
    upper: difference + halfWidth,
  };
};

// Run costs have heavy tails a few runs may not show yet: a cost's spread is taken as at least half its mean.
const meanAndVarianceOf = (values: readonly number[]) => {
  const mean = values.reduce((sum, each) => sum + each, 0) / values.length;
  const variance =
    values.reduce((sum, each) => sum + (each - mean) ** 2, 0) / values.length;

  return { mean, variance: Math.max(variance, (mean / 2) ** 2) };
};

// The variant's extra spend over as many live runs, once both arms have enough costs to average, with a lower bound from the same confidence sequence as the guards.
const extraCostOf = (
  runs: readonly CanaryRun[],
  alpha: number,
): { readonly extraCost: number; readonly extraCostAtLeast: number } => {
  const costsOf = (arm: CanaryArm) =>
    runs.flatMap((each) =>
      each.arm === arm && each.cost !== null ? [each.cost] : [],
    );
  const live = costsOf('live');
  const variant = costsOf('variant');

  if (
    live.length < CANARY_LEAST_SETTLED ||
    variant.length < CANARY_LEAST_SETTLED
  ) {
    return { extraCost: 0, extraCostAtLeast: 0 };
  }

  const t = live.length + variant.length;
  const share = variant.length / t;
  const ofLive = meanAndVarianceOf(live);
  const ofVariant = meanAndVarianceOf(variant);
  const difference = ofVariant.mean - ofLive.mean;
  const halfWidth = halfWidthOf(
    ofVariant.variance / share + ofLive.variance / (1 - share),
    t,
    alpha,
  );

  return {
    extraCost: Math.max(0, variant.length * difference),
    extraCostAtLeast: Math.max(0, variant.length * (difference - halfWidth)),
  };
};

const decisionOf = (
  live: ArmTally,
  variant: ArmTally,
  guards: readonly GuardReading[],
  wanted: readonly CanaryGuard[],
  extraCostAtLeast: number,
  terms: CanaryTerms,
): CanaryDecision => {
  const unsettled = [live, variant].some(
    (arm) =>
      arm.settled < CANARY_LEAST_SETTLED ||
      arm.settled < LEAST_SETTLED_SHARE * arm.runs,
  );

  if (unsettled) {
    return { kind: 'continue' };
  }
  if (extraCostAtLeast > terms.ceiling) {
    return { kind: 'fail', on: 'cost' };
  }

  const worse = guards.find((each) => each.lower > terms.margin);

  if (worse) {
    return { kind: 'fail', on: worse.guard };
  }

  return wanted.every((guard) => guards.some((each) => each.guard === guard)) &&
    guards.every((each) => each.upper < terms.margin)
    ? { kind: 'pass' }
    : { kind: 'continue' };
};

export const canaryReadingOf = (
  runs: readonly CanaryRun[],
  terms: CanaryTerms,
  patternFrom: PatternSource | null,
): CanaryReading => {
  const live = tallyOf(runs, 'live');
  const variant = tallyOf(runs, 'variant');
  const read = CANARY_GUARDS.filter(
    (guard) => guard !== 'pattern' || patternFrom !== null,
  );
  // Bonferroni over the guards read and the cost ceiling, so the canary as a whole errs at most alpha.
  const tests = read.length + 1;
  const guards = read.flatMap((guard) => {
    const reading = guardReadingOf(runs, guard, terms.alpha / tests);

    return reading ? [reading] : [];
  });
  const { extraCost, extraCostAtLeast } = extraCostOf(
    runs,
    terms.alpha / tests,
  );

  return {
    live,
    variant,
    extraCost,
    extraCostAtLeast,
    guards,
    patternFrom: guards.some((each) => each.guard === 'pattern')
      ? patternFrom
      : null,
    // The pattern guard decides only once both arms have runs it could read; the other guards always do.
    decision: decisionOf(
      live,
      variant,
      guards,
      read.filter((guard) => guard !== 'pattern'),
      extraCostAtLeast,
      terms,
    ),
  };
};
