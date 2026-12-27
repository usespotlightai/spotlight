import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SearchVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(searchId: string) {
    super(`Search ${searchId} has changed. Reload and try again.`);
    this.name = 'SearchVersionConflictError';
  }
}
