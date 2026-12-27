import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AlreadyInvitedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(email: string) {
    super(
      `Someone just invited ${email} to this workspace. Check pending invitations before trying again.`,
    );
    this.name = 'AlreadyInvitedError';
  }
}
