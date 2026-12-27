import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PushSubscriptionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The push subscription has changed. Reload and try again.');
    this.name = 'PushSubscriptionVersionConflictError';
  }
}
