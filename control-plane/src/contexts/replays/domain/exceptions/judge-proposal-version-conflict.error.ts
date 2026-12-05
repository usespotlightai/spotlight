import type { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class JudgeProposalVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: JudgeProposalId) {
    super(
      `Judge proposal ${id.value} changed since it was loaded. Please try again.`,
    );
    this.name = 'JudgeProposalVersionConflictError';
  }
}
