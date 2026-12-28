import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// What a search that was to replace a scheduled one was checked against is no longer so: that one ended, or their replay set changed or is in use.
export class StationMovedOnError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(
      `Station ${stationId.value} changed while a search was starting. Please ask for it again.`,
    );
    this.name = 'StationMovedOnError';
  }
}
