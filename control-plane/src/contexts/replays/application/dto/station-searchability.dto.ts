import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';

export interface StationSearchabilityDto {
  readonly stationId: string;
  readonly searchable: boolean;
  readonly calibration: CalibrationStatus['kind'] | null;
  readonly reasons: readonly NotSearchableText[];
  // Set while the station is calibrated with a caveat and searches go on.
  readonly caveat: string | null;
}
