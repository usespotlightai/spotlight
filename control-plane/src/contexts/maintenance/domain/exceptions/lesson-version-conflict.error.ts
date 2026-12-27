import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class LessonVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The lesson has changed. Reload and try again.');
    this.name = 'LessonVersionConflictError';
  }
}
