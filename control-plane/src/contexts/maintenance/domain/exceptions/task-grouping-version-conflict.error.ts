import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskGroupingVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The task grouping changed since you loaded it. Please reload and try again.',
    );
    this.name = 'TaskGroupingVersionConflictError';
  }
}
