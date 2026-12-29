import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TaskVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Task ${id} has changed. Reload and try again.`);
    this.name = 'TaskVersionConflictError';
  }
}
