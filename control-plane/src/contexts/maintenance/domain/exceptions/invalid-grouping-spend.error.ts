import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidGroupingSpendError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A grouping spend ${reason}.`);
    this.name = 'InvalidGroupingSpendError';
  }
}
