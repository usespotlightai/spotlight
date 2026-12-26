import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReviewVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Review ${id} has changed. Reload and try again.`);
    this.name = 'ReviewVersionConflictError';
  }
}
