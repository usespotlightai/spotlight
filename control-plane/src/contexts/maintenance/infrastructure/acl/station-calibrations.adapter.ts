import type { StationCalibrationsPort } from '@maintenance/application/ports/station-calibrations.port';
import type { CalibrationRereadsPort } from '@replays/application/ports/calibration-rereads.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class StationCalibrations implements StationCalibrationsPort {
  constructor(private readonly rereads: CalibrationRereadsPort) {}

  sidesChanged(stationId: StationId): Promise<void> {
    return this.rereads.sidesChanged(stationId.value);
  }
}
