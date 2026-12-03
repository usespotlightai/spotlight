import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class CanaryVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(canaryId: string) {
    super(`Canary ${canaryId} changed while it was being saved.`);
    this.name = 'CanaryVersionConflictError';
  }
}
