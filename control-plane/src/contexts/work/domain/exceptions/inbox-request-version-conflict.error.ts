import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InboxRequestVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Inbox request ${id} has changed. Reload and try again.`);
    this.name = 'InboxRequestVersionConflictError';
  }
}
