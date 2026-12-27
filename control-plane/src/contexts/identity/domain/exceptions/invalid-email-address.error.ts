import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class InvalidEmailAddressError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(raw: string) {
    super(`Invalid email address: ${raw}`);
    this.name = 'InvalidEmailAddressError';
  }
}
