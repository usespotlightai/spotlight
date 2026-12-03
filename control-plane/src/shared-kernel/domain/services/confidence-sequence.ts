// Always-valid confidence sequences (Waudby-Smith et al., time-uniform central limit theory): bounds on a mean that hold at
// every number of terms at once, so a reading may be looked at after each new run and stop as soon as it is clear.

// The term count the sequence is tightest at.
const TIGHTEST_AT = 200;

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
export const smoothed = (count: number, of: number): number =>
  (count + 1) / (of + 2);
