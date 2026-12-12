import type { ClaimRef } from '@replays/domain/services/claim-change-selection';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';

const LEEWAY = 1e-9;

// The reading judged at least one piece of work people sent back.
const readsSentBack = (figures: CalibrationFigures): boolean =>
  figures.sentBackRuns > 0;

// Loosens the judge: it removes a claim, even beside one it adds or rewords, or it passes more accepted work than before, as a reword can.
const loosens = (
  changes: readonly ClaimRef[],
  reading: {
    readonly before: CalibrationFigures;
    readonly after: CalibrationFigures;
  },
): boolean =>
  changes.some((each) => each.change === 'remove') ||
  (reading.before.success !== null &&
    reading.after.success !== null &&
    reading.after.success > reading.before.success + LEEWAY);

/**
 * R11-P3-20: a judge change that loosens the judge, read on no work people
 * sent back, is held rather than opened, as nothing shows the looser judge
 * still fails that work. A later reading of that side releases it, and a
 * person may send it anyway. A change that only tightens the judge is not
 * held.
 */
export const BlindLooseningHold = {
  readsSentBack,

  holds(
    taken: readonly ClaimRef[],
    reading: {
      readonly before: CalibrationFigures;
      readonly after: CalibrationFigures;
    },
  ): boolean {
    return (
      taken.length > 0 &&
      loosens(taken, reading) &&
      !readsSentBack(reading.before) &&
      !readsSentBack(reading.after)
    );
  },

  releasedBy(later: CalibrationFigures): boolean {
    return readsSentBack(later);
  },
} as const;
