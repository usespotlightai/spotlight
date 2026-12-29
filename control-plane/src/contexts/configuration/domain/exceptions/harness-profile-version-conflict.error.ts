import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HarnessProfileVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(`Harness profile ${key} has changed. Reload and try again.`);
    this.name = 'HarnessProfileVersionConflictError';
  }
}
