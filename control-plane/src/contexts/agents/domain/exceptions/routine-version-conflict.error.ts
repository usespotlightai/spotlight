import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RoutineVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(title: string) {
    super(`${title} has changed. Reload and try again.`);
    this.name = 'RoutineVersionConflictError';
  }
}
