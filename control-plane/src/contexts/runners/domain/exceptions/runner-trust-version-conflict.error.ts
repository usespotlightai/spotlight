import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunnerTrustVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(trustId: string) {
    super(`Runner trust ${trustId} has changed. Reload and try again.`);
    this.name = 'RunnerTrustVersionConflictError';
  }
}
