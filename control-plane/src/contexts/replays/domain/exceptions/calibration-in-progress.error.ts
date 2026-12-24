import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class CalibrationInProgressError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(
      `Station ${stationId.value} is being calibrated on more of its tasks. A search starts once that ends.`,
    );
    this.name = 'CalibrationInProgressError';
  }
}
