import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class GroupingSpendVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The grouping spend has changed. Reload and try again.');
    this.name = 'GroupingSpendVersionConflictError';
  }
}
