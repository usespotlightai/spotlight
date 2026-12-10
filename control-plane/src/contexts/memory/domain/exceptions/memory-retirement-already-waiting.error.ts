import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryRetirementAlreadyWaitingError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly revisionId: string) {
    super(
      `A pull request that deletes memory ${revisionId} already waits for the team.`,
    );
    this.name = 'MemoryRetirementAlreadyWaitingError';
  }
}
