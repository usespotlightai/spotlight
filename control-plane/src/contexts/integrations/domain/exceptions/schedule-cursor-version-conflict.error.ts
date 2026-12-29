import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ScheduleCursorVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(`The schedule cursor for ${integration} has changed. Try again.`);
    this.name = 'ScheduleCursorVersionConflictError';
  }
}
