import { calibrationStartRefusal } from '@replays/application/rendering/station-change-refusals';
import type { PlanRefusal } from '@replays/application/services/replay-calibrations.service';

// Why a calibration started now would not start, in the words its start answers.
export const calibrationPlanRefusal = (refusal: PlanRefusal): string => {
  switch (refusal.outcome) {
    case 'searching':
      return 'A search of the station is running; it calibrates the station with its own replay.';
    case 'measuring':
      return 'A calibration of the station is already running.';
    case 'too-few-tasks':
    case 'too-few-sent-back':
    case 'ceiling-too-low':
    case 'awaiting-live-runs':
      return calibrationStartRefusal(refusal);
  }
};
