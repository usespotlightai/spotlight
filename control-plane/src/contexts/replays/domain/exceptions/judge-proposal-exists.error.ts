import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

// Another proposal was made from the same evidence at the station first, such as a second take of a draft at the same time.
export class JudgeProposalExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(stationId: StationId) {
    super(
      `Station ${stationId.value} has a judge proposal made from this evidence already.`,
    );
    this.name = 'JudgeProposalExistsError';
  }
}
