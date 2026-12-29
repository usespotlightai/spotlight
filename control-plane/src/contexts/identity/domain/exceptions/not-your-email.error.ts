import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotYourEmailError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'This link is for another account. Sign in to that account to verify the email address.',
    );
    this.name = 'NotYourEmailError';
  }
}
