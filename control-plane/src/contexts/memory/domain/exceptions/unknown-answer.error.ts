import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownAnswerError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(reference: string) {
    super(
      `Answer ${reference} not found. Use the reference that Spotlight gave you with the answer.`,
    );
    this.name = 'UnknownAnswerError';
  }
}
