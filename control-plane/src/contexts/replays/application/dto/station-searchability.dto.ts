import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';

export interface StationSearchabilityDto {
  readonly stationId: string;
  readonly searchable: boolean;
  readonly calibration: CalibrationStatus['kind'] | null;
  readonly reasons: readonly NotSearchableText[];
}
