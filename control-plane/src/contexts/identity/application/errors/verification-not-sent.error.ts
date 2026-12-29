import { ApplicationError } from '@shared-kernel/application/errors/application-error';

export class VerificationNotSentError extends ApplicationError {
  readonly kind = 'upstream-error' as const;

  constructor(email: string) {
    super(
      `Couldn’t send the verification email to ${email}. Try sending it again in a minute.`,
    );
    this.name = 'VerificationNotSentError';
  }
}
