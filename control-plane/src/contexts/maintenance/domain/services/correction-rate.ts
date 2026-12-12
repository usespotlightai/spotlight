// Corrections per run in two windows. Whether a merged change made the station better or worse is Insights' answer (change-outcome), so this rate gives no verdict.

export interface RateWindow {
  readonly corrections: number;
  readonly runs: number;
}

export interface CorrectionRates {
  readonly before: number | null;
  readonly after: number | null;
}

const rateOf = (window: RateWindow): number | null =>
  window.runs > 0 ? window.corrections / window.runs : null;

export const correctionRatesOf = (
  before: RateWindow,
  after: RateWindow,
): CorrectionRates => ({ before: rateOf(before), after: rateOf(after) });
