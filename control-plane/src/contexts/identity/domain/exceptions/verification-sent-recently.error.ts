import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class VerificationSentRecentlyError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(email: string) {
    super(
      `Spotlight sent a verification link to ${email} less than a minute ago. Wait a minute before requesting another.`,
    );
    this.name = 'VerificationSentRecentlyError';
  }
}
