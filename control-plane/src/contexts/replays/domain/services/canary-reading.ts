import { normalQuantile } from '@replays/domain/services/normal-quantile';
import type {
  CanaryAim,
  CanaryConfidence,
} from '@replays/domain/value-objects/canary-state';
import {
  halfWidthOf,
  smoothed,
} from '@shared-kernel/domain/services/confidence-sequence';

// The live comparison of a canary: a station's live config against the approved config it runs on a task-hash share of its tasks.
// Each guard is a per-run rate, worse when higher. Every read uses an always-valid confidence sequence (Waudby-Smith et al.,
// time-uniform central limit theory) on the difference of the arms' rates, so it may stop as soon as it is clear: it fails once
// a guard is worse by more than the margin, and passes on the strict margin at high confidence.
// A canary aimed at a pattern also passes once the pattern went down and no quality guard is worse by more than the harm
// margin, at medium confidence. Its window end is one more look at a fixed horizon, with half the error rate.
// A pass needs every one of its tests, so a false pass errs at most alpha / tests + alpha / 2; a false fail needs any one, so
// the fail tests split alpha between them.

const CANARY_ARMS = ['live', 'variant'] as const;

export type CanaryArm = (typeof CANARY_ARMS)[number];

export const CANARY_GUARDS = [
  'sent-back-or-held',
  'check-failed',
  'pattern',
] as const;

type CanaryGuard = (typeof CANARY_GUARDS)[number];

// The guards a change must not make worse, whatever it is for.
const QUALITY_GUARDS = [
  'sent-back-or-held',
  'check-failed',
] as const satisfies readonly CanaryGuard[];

export type PatternSource = 'signal' | 'corrections';

// One run ordered while the canary ran, once its outcome is known. A null guard was not read for the run.
export interface CanaryRun {
  readonly runId: string;
  readonly arm: CanaryArm;
  readonly settled: boolean;
  // Null for a run with no station verdict, as one that failed: the guard does not read it.
  readonly sentBackOrHeld: boolean | null;
  readonly checkFailed: boolean;
  readonly pattern: boolean | null;
  readonly cost: number | null;
}

/**
 * The runs of a canary to read on its pattern: a variant run held to the live
 * arm's settled runs where the signal compares, so a cost pattern shows until
 * it costs clearly less than the live arm, not a fixed amount; a live run held
 * to none.
 */
export const canaryPatternRunsOf = <
  Run extends {
    readonly runId: string;
    readonly taskId: string;
    readonly arm: CanaryArm;
    readonly settled: boolean;
  },
>(
  runs: readonly Run[],
): {
  readonly runId: string;
  readonly taskId: string;
  readonly against?: readonly string[];
}[] => {
  const live = runs.flatMap((each) =>
    each.arm === 'live' && each.settled ? [each.runId] : [],
  );

  return runs.map((each) => ({
    runId: each.runId,
    taskId: each.taskId,
    // Until the live arm settled a run, a variant run is held to the absolute bar.
    ...(each.arm === 'variant' && live.length > 0 ? { against: live } : {}),
  }));
};

export interface CanaryTerms {
  readonly aim: CanaryAim;
  // The strict margin, and the wider one a pattern canary's quality guards may pass on at medium confidence.
  readonly margin: number;
  readonly harmMargin: number;
  readonly alpha: number;
  // Extra spend of the variant arm over what live would have cost for its runs.
  readonly ceiling: number;
  // The window ended: the look at the fixed horizon.
  readonly final: boolean;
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
  // The one-sided upper bound at the fixed horizon, valid only for the look at the window end.
  readonly upperAtEnd: number;
}

// At the window end: pattern-unclear when the pattern did not go down significantly; unclear when it did but a quality guard could not be bounded, or nothing could be read.
export type CanaryDecision =
  | { readonly kind: 'continue' }
  | { readonly kind: 'pass'; readonly confidence: CanaryConfidence }
  | { readonly kind: 'fail'; readonly on: CanaryGuard | 'cost' }
  | { readonly kind: 'pattern-unclear' }
  | { readonly kind: 'unclear' };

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

// The spread of the difference of two rates, per run read, with this share of the runs on the variant.
export const differenceVarianceOf = (
  live: { readonly count: number; readonly of: number },
  variant: { readonly count: number; readonly of: number },
  share: number,
): number => {
  const variantRate = smoothed(variant.count, variant.of);
  const liveRate = smoothed(live.count, live.of);

  return (
    (variantRate * (1 - variantRate)) / share +
    (liveRate * (1 - liveRate)) / (1 - share)
  );
};

// The window end's share of the error rate, and its one-sided z.
export const endAlphaOf = (alpha: number): number => alpha / 2;

const endZOf = (alpha: number): number => normalQuantile(1 - endAlphaOf(alpha));

const guardReadingOf = (
  runs: readonly CanaryRun[],
  guard: CanaryGuard,
  alpha: number,
  endZ: number,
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
  const difference = variant.count / variant.of - live.count / live.of;
  const variance = differenceVarianceOf(live, variant, variant.of / t);
  const halfWidth = halfWidthOf(variance, t, alpha);

  return {
    guard,
    live,
    variant,
    difference,
    lower: difference - halfWidth,
    upper: difference + halfWidth,
    upperAtEnd: difference + endZ * Math.sqrt(variance / t),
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

interface Read {
  readonly patternFrom: PatternSource | null;
  readonly live: ArmTally;
  readonly variant: ArmTally;
  readonly guards: readonly GuardReading[];
  readonly extraCost: number;
  readonly extraCostAtLeast: number;
}

const patternDecisionOf = (
  { guards, extraCost, patternFrom }: Read,
  terms: CanaryTerms,
): CanaryDecision => {
  // Corrections come late, so only the pattern's own signal can show it went down.
  const pattern =
    patternFrom === 'signal'
      ? guards.find((each) => each.guard === 'pattern')
      : undefined;
  const quality = guards.filter((each) =>
    QUALITY_GUARDS.some((guard) => guard === each.guard),
  );
  const cheap = extraCost <= terms.ceiling;
  const allRead =
    pattern !== undefined && quality.length === QUALITY_GUARDS.length;

  if (
    allRead &&
    cheap &&
    pattern.upper < 0 &&
    quality.every((each) => each.upper < terms.harmMargin)
  ) {
    return {
      kind: 'pass',
      confidence: quality.every((each) => each.upper < terms.margin)
        ? 'high'
        : 'medium',
    };
  }
  if (!terms.final) {
    return { kind: 'continue' };
  }
  if (!allRead) {
    return { kind: 'unclear' };
  }
  if (!(pattern.upperAtEnd < 0)) {
    return { kind: 'pattern-unclear' };
  }

  return cheap && quality.every((each) => each.upperAtEnd < terms.harmMargin)
    ? { kind: 'pass', confidence: 'medium' }
    : { kind: 'unclear' };
};

const noWorseDecisionOf = (
  { guards, extraCost }: Read,
  terms: CanaryTerms,
): CanaryDecision => {
  const allRead = QUALITY_GUARDS.every((guard) =>
    guards.some((each) => each.guard === guard),
  );

  if (
    allRead &&
    extraCost <= terms.ceiling &&
    guards.every((each) => each.upper < terms.margin)
  ) {
    return { kind: 'pass', confidence: 'high' };
  }

  return terms.final ? { kind: 'unclear' } : { kind: 'continue' };
};

const decisionOf = (read: Read, terms: CanaryTerms): CanaryDecision => {
  const unsettled = [read.live, read.variant].some(
    (arm) =>
      arm.settled < CANARY_LEAST_SETTLED ||
      arm.settled < LEAST_SETTLED_SHARE * arm.runs,
  );

  // Before the end look too: the window end is looked at once, on the first read with its runs settled.
  if (unsettled) {
    return { kind: 'continue' };
  }
  if (read.extraCostAtLeast > terms.ceiling) {
    return { kind: 'fail', on: 'cost' };
  }

  const worse = read.guards.find((each) => each.lower > terms.margin);

  if (worse) {
    return { kind: 'fail', on: worse.guard };
  }

  return terms.aim === 'pattern'
    ? patternDecisionOf(read, terms)
    : noWorseDecisionOf(read, terms);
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
  const endZ = endZOf(terms.alpha);
  const guards = read.flatMap((guard) => {
    const reading = guardReadingOf(runs, guard, terms.alpha / tests, endZ);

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
    decision: decisionOf(
      { patternFrom, live, variant, guards, extraCost, extraCostAtLeast },
      terms,
    ),
  };
};
