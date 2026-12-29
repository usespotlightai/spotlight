import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_NAMES = Symbol('INSIGHTS_STATION_NAMES');

export interface StationNamesPort {
  // Whether the station is on no line any more, because somebody deleted it or its line.
  isDeleted(stationId: StationId): Promise<boolean>;

  nameOf(stationId: StationId): Promise<string | null>;
}
