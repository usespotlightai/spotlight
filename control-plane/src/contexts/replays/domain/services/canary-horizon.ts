import {
  CANARY_GUARDS,
  CANARY_LEAST_SETTLED,
  differenceVarianceOf,
  endAlphaOf,
} from '@replays/domain/services/canary-reading';
import { normalQuantile } from '@replays/domain/services/normal-quantile';
import type { CanaryAim } from '@replays/domain/value-objects/canary-state';
import {
  halfWidthOf,
  smoothed,
} from '@shared-kernel/domain/services/confidence-sequence';

interface Count {
  readonly count: number;
  readonly of: number;
}

// How the station's live runs went lately: how many it takes a day, and how often its settled runs were sent back or held,
// failed their checks, or, read on its own signal, showed the pattern the search was asked for.
export interface StationBaseline {
  readonly runsPerDay: number;
  // The live runs it looked at, of which the pattern's signal could read pattern.of.
  readonly runs: number;
  readonly sentBackOrHeld: Count;
  readonly checkFailed: Count;
  // Null when the pattern cannot be read on its own signal.
  readonly pattern: Count | null;
}

export interface HorizonTerms {
  readonly share: number;
  readonly margin: number;
  // The widest harm margin the line allows a pattern canary's quality guards.
  readonly harmMargin: number;
  readonly alpha: number;
  readonly windowDays: number;
  // A person asked for a canary at least this long, after one that ran too short to show the pattern go down.
  readonly atLeastDays?: number;
}

// When a canary at this station can decide: in how many days, on what harm margin, or that its window is too short.
// Days is null when no horizon within a year would do.
export type CanaryHorizon =
  | {
      readonly decidable: true;
      readonly aim: CanaryAim;
      readonly days: number;
      readonly harmMargin: number;
    }
  | {
      readonly decidable: false;
      readonly aim: CanaryAim;
      readonly days: number | null;
    };

// The canary is planned to decide with this chance when the config does what it is for and nothing else.
const POWER = 0.8;

const LONGEST_DAYS = 365;

const rateOf = (count: Count): number => smoothed(count.count, count.of);

// The spread of the difference after n runs, with both arms at the same rate.
const unchangedSpreadOf = (rate: number, n: number, share: number): number =>
  Math.sqrt(
    differenceVarianceOf(
      { count: rate * (1 - share) * n, of: (1 - share) * n },
      { count: rate * share * n, of: share * n },
      share,
    ) / n,
  );

// A pattern canary decides once it would show the pattern gone and bound every quality guard within the harm margin, at the fixed horizon.
const patternHorizonAt = (
  baseline: StationBaseline,
  pattern: Count,
  terms: HorizonTerms,
  n: number,
): number | null => {
  const reach =
    normalQuantile(1 - endAlphaOf(terms.alpha)) + normalQuantile(POWER);
  const live = rateOf(pattern);
  // Only the runs its signal can read count for the pattern.
  const read = n * Math.min(1, pattern.of / Math.max(1, baseline.runs));
  const gone = Math.sqrt(
    differenceVarianceOf(
      { count: live * (1 - terms.share) * read, of: (1 - terms.share) * read },
      { count: 0, of: terms.share * read },
      terms.share,
    ) / read,
  );

  if (live < reach * gone) {
    return null;
  }

  const needed = Math.max(
    ...[baseline.sentBackOrHeld, baseline.checkFailed].map(
      (each) => reach * unchangedSpreadOf(rateOf(each), n, terms.share),
    ),
  );

  return needed <= terms.harmMargin ? Math.max(terms.margin, needed) : null;
};

// A canary without the pattern's signal decides only on the strict margin, read on its always-valid bounds.
const noWorseHorizonAt = (
  baseline: StationBaseline,
  terms: HorizonTerms,
  n: number,
): boolean => {
  const alpha = terms.alpha / (CANARY_GUARDS.length + 1);
  const slack = normalQuantile(POWER);

  return [baseline.sentBackOrHeld, baseline.checkFailed].every((each) => {
    const spread = unchangedSpreadOf(rateOf(each), n, terms.share);

    return (
      halfWidthOf(spread * spread * n, n, alpha) + slack * spread < terms.margin
    );
  });
};

export const canaryHorizonOf = (
  baseline: StationBaseline,
  terms: HorizonTerms,
): CanaryHorizon => {
  const pattern = baseline.pattern;
  const aim: CanaryAim = pattern ? 'pattern' : 'no-worse';
  const fewest = Math.min(terms.share, 1 - terms.share);

  for (let days = terms.atLeastDays ?? 1; days <= LONGEST_DAYS; days += 1) {
    const n = baseline.runsPerDay * days;

    if (fewest * n < CANARY_LEAST_SETTLED) {
      continue;
    }

    const harmMargin = pattern
      ? patternHorizonAt(baseline, pattern, terms, n)
      : noWorseHorizonAt(baseline, terms, n)
        ? terms.margin
        : null;

    if (harmMargin !== null) {
      return days <= terms.windowDays
        ? { decidable: true, aim, days, harmMargin }
        : { decidable: false, aim, days };
    }
  }

  return { decidable: false, aim, days: null };
};

const DAY_MS = 24 * 60 * 60_000;

// A pattern canary's window ends at its horizon, where it looks once more; one aimed at no worse runs the line's whole window.
export const canaryWindowOf = (
  horizon: Extract<CanaryHorizon, { decidable: true }>,
  startedAt: Date,
  windowMilliseconds: number,
): { readonly decidableBy: Date; readonly endsAt: Date } => {
  const decidableBy = new Date(startedAt.getTime() + horizon.days * DAY_MS);

  return {
    decidableBy,
    endsAt:
      horizon.aim === 'pattern'
        ? decidableBy
        : new Date(startedAt.getTime() + windowMilliseconds),
  };
};

// How many days a canary at this volume would need to show the drop the last one saw, with the canary's power; null when it saw no drop or would need over a year.
export const daysToShowDropOf = (
  seen: { readonly live: Count; readonly variant: Count },
  terms: {
    readonly share: number;
    readonly alpha: number;
    readonly runsPerDay: number;
  },
): number | null => {
  const drop =
    seen.live.count / seen.live.of - seen.variant.count / seen.variant.of;

  if (!(drop > 0) || !(terms.runsPerDay > 0)) {
    return null;
  }

  const reach =
    normalQuantile(1 - endAlphaOf(terms.alpha)) + normalQuantile(POWER);
  const variance = differenceVarianceOf(seen.live, seen.variant, terms.share);
  const days = Math.ceil((variance * (reach / drop) ** 2) / terms.runsPerDay);

  return days <= LONGEST_DAYS ? days : null;
};
