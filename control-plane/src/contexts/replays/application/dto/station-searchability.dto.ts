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
  readonly sentBackShortfall: SentBackShortfallText | null;
}

export interface SentBackShortfallText {
  readonly tasks: number;
  readonly needed: number;
  readonly note: string;
}
