import type { WatchedStation } from '@insights/domain/aggregates/station-alert-state.aggregate';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const OPEN_ALERT_STATIONS = Symbol('OPEN_ALERT_STATIONS');

export interface OpenAlertStationsPort {
  // Every station with an open alert once, by id, from the one after this. It reads no alert itself, so one that cannot be read hides no station.
  page(
    after: StationId | null,
    most: number,
  ): Promise<readonly WatchedStation[]>;
}
