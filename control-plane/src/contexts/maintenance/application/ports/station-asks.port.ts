import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { AsksRead } from '@maintenance/domain/value-objects/station-ask';

export const STATION_ASKS = Symbol('MAINTENANCE_STATION_ASKS');

export interface StationAsksRead {
  readonly after: Date;
  readonly until: Date;
  readonly asks: number;
}

export interface StationAsksPort {
  askedBetween(place: UsageRunsPlace, read: StationAsksRead): Promise<AsksRead>;
}
