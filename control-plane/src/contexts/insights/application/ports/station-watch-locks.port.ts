import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_WATCH_LOCKS = Symbol('INSIGHTS_STATION_WATCH_LOCKS');

export interface StationWatchLocksPort {
  // Holds the station until the surrounding transaction ends. Take it after the locks of the workspace and the team, and before those of tasks: everybody who takes several takes them in that order.
  hold(stationId: StationId): Promise<void>;
}
