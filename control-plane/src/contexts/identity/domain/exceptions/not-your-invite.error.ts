import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NotYourInviteError extends DomainError {
  readonly kind = 'not-allowed' as const;

  constructor(readonly invited: string) {
    super(`Sign in as ${invited} to accept this invitation.`);
    this.name = 'NotYourInviteError';
  }
}
