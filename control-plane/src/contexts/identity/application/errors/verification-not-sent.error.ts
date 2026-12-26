import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class VerificationNotSentError extends ApplicationError {
  readonly kind = 'upstream-error' as const;

  constructor(email: string) {
    super(
      `Couldn’t send the verification email to ${email}. Resend it to try again.`,
    );
    this.name = 'VerificationNotSentError';
  }
}
