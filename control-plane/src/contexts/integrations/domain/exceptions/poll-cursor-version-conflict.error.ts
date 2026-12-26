import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PollCursorVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(integration: string) {
    super(`The polling cursor for ${integration} has changed. Try again.`);
    this.name = 'PollCursorVersionConflictError';
  }
}
