import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HarnessHoldVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(harness: string) {
    super(`The hold on ${harness} has changed. Reload and try again.`);
    this.name = 'HarnessHoldVersionConflictError';
  }
}
