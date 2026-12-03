import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import type { CalibrationShortfall } from '@replays/domain/services/replay-calibration';

export interface CalibrationReadingDto {
  readonly replayId: string;
  readonly fingerprint: string;
  readonly rubricVersion: string | null;
  readonly measuredAt: string;
  readonly runs: number;
  readonly succeeded: number;
  readonly success: number | null;
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly discordance: number | null;
}

export interface StationCalibrationDto {
  readonly stationId: string;
  readonly setId: string;
  readonly status: CalibrationStatus['kind'];
  readonly shortfalls: readonly CalibrationShortfall[];
  readonly reading: CalibrationReadingDto | null;
  readonly measuringReplayId: string | null;
  readonly refuses: boolean;
  readonly minSuccess: number;
  readonly maxDiscordance: number;
  readonly minTasks: number;
}

export type StationCalibrationStarted =
  | { readonly outcome: 'started' | 'measuring'; readonly id: string }
  | {
      readonly outcome: 'no-replay-check' | 'no-runs-to-replay' | 'searching';
    }
  | { readonly outcome: 'forbidden'; readonly act: string };
