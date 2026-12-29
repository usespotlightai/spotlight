import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TooManyEmailsError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(most: number) {
    super(
      `You’ve reached the limit of ${most} additional email addresses. Remove one before adding another.`,
    );
    this.name = 'TooManyEmailsError';
  }
}
