import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class CanaryEndedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(canaryId: string) {
    super(`Canary ${canaryId} has already ended.`);
    this.name = 'CanaryEndedError';
  }
}
