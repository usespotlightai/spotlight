import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';

export interface StationSearchabilityDto {
  readonly stationId: string;
  readonly searchable: boolean;
  readonly calibration: CalibrationStatus['kind'] | null;
  readonly reasons: readonly NotSearchableText[];
  // Set whenever a search is not refused and the live config does not plainly track live.
  readonly caveat: string | null;
  // Set while the station is judged on the handover question and has too few first runs people sent back to calibrate.
  readonly sentBackLack: SentBackLackText | null;
  // Set while searches skip the station because its written search ceiling is too low.
  readonly raise: CeilingRaiseDto | null;
}

export interface SentBackLackText {
  readonly tasks: number;
  readonly needed: number;
  readonly note: string;
}
