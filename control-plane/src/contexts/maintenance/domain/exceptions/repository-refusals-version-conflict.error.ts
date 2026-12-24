import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RepositoryRefusalsVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'What GitHub refuses the team changed since you loaded it. Please reload and try again.',
    );
    this.name = 'RepositoryRefusalsVersionConflictError';
  }
}
