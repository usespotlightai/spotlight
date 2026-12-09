import type { StationCalibration } from '@replays/domain/aggregates/station-calibration.aggregate';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface StationCalibrationRepository {
  forConfig(
    stationId: StationId,
    fingerprint: StationFingerprint,
    rubricVersion: RubricVersion | null,
  ): Promise<StationCalibration | null>;

  // The station's readings, newest first.
  ofStation(stationId: StationId): Promise<readonly StationCalibration[]>;

  ofSet(setId: ReplaySetId): Promise<readonly StationCalibration[]>;

  add(calibration: StationCalibration): Promise<void>;

  save(calibration: StationCalibration): Promise<void>;
}
