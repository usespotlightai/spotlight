import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class SearchInProgressError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(
      `A search is already running at station ${stationId.value}. Stop it before starting another.`,
    );
    this.name = 'SearchInProgressError';
  }
}
