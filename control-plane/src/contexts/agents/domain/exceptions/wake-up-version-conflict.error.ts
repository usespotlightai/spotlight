import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class WakeUpVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The wake-up changed while saving. Try again.');
    this.name = 'WakeUpVersionConflictError';
  }
}
