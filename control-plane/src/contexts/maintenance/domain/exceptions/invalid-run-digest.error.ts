import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidRunDigestError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`A run digest ${reason}.`);
    this.name = 'InvalidRunDigestError';
  }
}
