const MIN_MEASURED_RUNS = 5;

export const RATE_VERDICTS = [
  'better',
  'worse',
  'unchanged',
  'insufficient',
] as const;

export type RateVerdict = (typeof RATE_VERDICTS)[number];

export interface RateWindow {
  readonly corrections: number;
  readonly runs: number;
}

export interface CorrectionRateChange {
  readonly before: number | null;
  readonly after: number | null;
  readonly verdict: RateVerdict;
}

const Z_95 = 1.96;

const rateOf = (window: RateWindow): number | null =>
  window.runs > 0 ? window.corrections / window.runs : null;

export const correctionRateChange = (
  before: RateWindow,
  after: RateWindow,
): CorrectionRateChange => {
  const was = rateOf(before);
  const is = rateOf(after);

  if (
    was === null ||
    is === null ||
    before.runs < MIN_MEASURED_RUNS ||
    after.runs < MIN_MEASURED_RUNS
  ) {
    return { before: was, after: is, verdict: 'insufficient' };
  }

  const spread = Math.sqrt(
    Math.max(was, 1 / before.runs) / before.runs +
      Math.max(is, 1 / after.runs) / after.runs,
  );
  const z = (was - is) / spread;

  return {
    before: was,
    after: is,
    verdict: z > Z_95 ? 'better' : z < -Z_95 ? 'worse' : 'unchanged',
  };
};
