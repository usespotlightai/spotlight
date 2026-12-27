import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TooManyVerificationsSentError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(most: number) {
    super(
      `You’ve reached the hourly limit of ${most} verification links. Try again later.`,
    );
    this.name = 'TooManyVerificationsSentError';
  }
}
