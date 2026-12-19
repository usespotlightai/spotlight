import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_THEMES = Symbol('REPLAYS_STATION_THEMES');

// A correction pattern and its corrections of one station's work.
export interface StationTheme {
  // The pattern's id, so a view links to it.
  readonly id: string;
  readonly key: string;
  readonly summary: string;
  readonly surfaced: boolean;
  readonly corrections: readonly {
    readonly taskId: string;
    readonly at: Date;
  }[];
}

/**
 * What people correct a station's work for (maintenance owns corrections and
 * provides this port): each correction pattern of the line with corrections of
 * that station's work, but those the team dismissed.
 */
export interface StationThemesPort {
  at(lineId: LineId, stationId: StationId): Promise<readonly StationTheme[]>;
}
