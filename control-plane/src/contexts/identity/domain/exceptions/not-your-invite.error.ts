import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotYourInviteError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor() {
    super(
      'This invitation is for another account. Sign in with the invited address.',
    );
    this.name = 'NotYourInviteError';
  }
}
