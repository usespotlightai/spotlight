import type { ClaimRef } from '@replays/domain/services/claim-change-selection';
import type { CalibrationFigures } from '@replays/domain/services/replay-calibration';

// Only removes claims: it adds, hardens and rewords none, so it can only pass more work.
const loosensOnly = (changes: readonly ClaimRef[]): boolean =>
  changes.length > 0 && changes.every((each) => each.change === 'remove');

// The reading judged at least one piece of work people sent back.
const readsSentBack = (figures: CalibrationFigures): boolean =>
  figures.sentBackRuns > 0;

/**
 * R11-P3-20: a judge change that only loosens the judge, read on no work
 * people sent back, is held rather than opened, as nothing shows the looser
 * judge still fails that work. A later reading of that side releases it, and
 * a person may send it anyway. A change that tightens the judge, alone or
 * with a loosening, is not held.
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
      loosensOnly(taken) &&
      !readsSentBack(reading.before) &&
      !readsSentBack(reading.after)
    );
  },

  releasedBy(later: CalibrationFigures): boolean {
    return readsSentBack(later);
  },
} as const;
