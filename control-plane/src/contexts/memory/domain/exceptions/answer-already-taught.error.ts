import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AnswerAlreadyTaughtError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'A memory was already proposed from this answer. Each answer can lead to one proposal.',
    );
    this.name = 'AnswerAlreadyTaughtError';
  }
}
