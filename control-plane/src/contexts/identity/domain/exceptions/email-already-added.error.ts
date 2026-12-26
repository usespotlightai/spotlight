import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class EmailAlreadyAddedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(email: string) {
    super(`Someone just added ${email}. Reload and try again.`);
    this.name = 'EmailAlreadyAddedError';
  }
}
