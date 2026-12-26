import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class StationCalibrationVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(
      `Replay calibration for station ${stationId.value} has changed. Try again.`,
    );
    this.name = 'StationCalibrationVersionConflictError';
  }
}
