import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_CALIBRATIONS = Symbol('MAINTENANCE_STATION_CALIBRATIONS');

// A station's calibrations read send-backs as corrections fault them; replays read them again when a correction is retracted or restored.
export interface StationCalibrationsPort {
  sidesChanged(stationId: StationId): Promise<void>;
}
