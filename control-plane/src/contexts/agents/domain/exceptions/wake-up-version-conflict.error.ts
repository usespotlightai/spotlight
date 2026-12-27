import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class WakeUpVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The wake-up was changed at the same time. Please try again.');
    this.name = 'WakeUpVersionConflictError';
  }
}
