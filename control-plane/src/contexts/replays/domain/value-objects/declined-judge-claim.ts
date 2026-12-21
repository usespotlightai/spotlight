import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';

const LEEWAY = 1e-9;

// What the claim did to the reading Spotlight proved it on: it failed more work people accepted, or the judge still passed work they sent back.
export type DeclinedClaimResult =
  | {
      readonly kind: 'accepted-worse';
      readonly succeeded: number;
      readonly runs: number;
      readonly succeededBefore: number;
      readonly runsBefore: number;
    }
  | {
      readonly kind: 'sent-back-passed';
      readonly passed: number;
      readonly runs: number;
    };

// A claim for what people send work back for that Spotlight tried on replays and declined as no better, under the station's live config (R11-P3-17).
export interface DeclinedJudgeClaim {
  readonly at: Date;
  // The claims it added or made must-hold.
  readonly claims: readonly string[];
  readonly result: DeclinedClaimResult | null;
}

// The accepted side getting worse decides a decline first; otherwise what the judge still passed on the sent-back side, while that is more than the bar allows.
export const declinedClaimResultOf = (
  before: CalibrationFigures,
  after: CalibrationFigures | null,
  maxSentBackSuccess: number,
): DeclinedClaimResult | null => {
  if (after === null) {
    return null;
  }
  if (
    before.success !== null &&
    after.success !== null &&
    after.success < before.success - LEEWAY
  ) {
    return {
      kind: 'accepted-worse',
      succeeded: after.succeeded,
      runs: after.runs,
      succeededBefore: before.succeeded,
      runsBefore: before.runs,
    };
  }

  return after.sentBackSuccess !== null &&
    after.sentBackSuccess > maxSentBackSuccess + LEEWAY
    ? {
        kind: 'sent-back-passed',
        passed: after.sentBackSucceeded,
        runs: after.sentBackRuns,
      }
    : null;
};
