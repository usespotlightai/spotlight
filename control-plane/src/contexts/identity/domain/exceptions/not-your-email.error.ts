import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotYourEmailError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(email: string) {
    super(
      `Another account added ${email}. Sign in to that account to verify the address.`,
    );
    this.name = 'NotYourEmailError';
  }
}
