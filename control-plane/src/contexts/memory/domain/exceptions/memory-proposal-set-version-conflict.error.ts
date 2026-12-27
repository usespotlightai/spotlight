import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryProposalSetVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Memory set ${id} has changed. Reload and try again.`);
    this.name = 'MemoryProposalSetVersionConflictError';
  }
}
