import { calibrationPauseText } from '@replays/application/rendering/calibration-pause.text';
import {
  CALIBRATION_HAS_NO_RUNS,
  CALIBRATION_SEARCHING,
  calibrationStartRefusal,
} from '@replays/application/rendering/station-change-refusals';
import type { CalibrationPlanning } from '@replays/application/services/replay-calibrations.service';

// Why a calibration started now would not start, in the words its start answers.
export const calibrationPlanRefusal = (
  refusal: NonNullable<CalibrationPlanning['refusal']>,
): string => {
  switch (refusal.outcome) {
    case 'judging-held':
      return refusal.reason;
    case 'no-runs-to-replay':
      return CALIBRATION_HAS_NO_RUNS;
    case 'searching':
      return CALIBRATION_SEARCHING;
    case 'measuring':
      return 'A calibration of the station is already running.';
    case 'paused':
      return calibrationPauseText(refusal.pause);
    case 'too-few-tasks':
    case 'too-few-sent-back':
    case 'ceiling-too-low':
    case 'over-month':
    case 'awaiting-live-runs':
      return calibrationStartRefusal(refusal);
  }
};
