import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class NoHeldJudgeProposalError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(`Station ${stationId.value} has no held judge proposal to send.`);
    this.name = 'NoHeldJudgeProposalError';
  }
}
