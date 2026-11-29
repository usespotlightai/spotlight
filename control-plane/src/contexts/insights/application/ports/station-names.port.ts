import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_NAMES = Symbol('INSIGHTS_STATION_NAMES');

export interface StationNamesPort {
  nameOf(stationId: StationId): Promise<string | null>;
}
