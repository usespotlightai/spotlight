import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class NoJudgeDraftError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly stationId: StationId) {
    super('Nothing is drafted to propose.');
    this.name = 'NoJudgeDraftError';
  }
}
