import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

/** The stack was drafted again since the person read the question, and asks another one in its place. */
export class QuestionChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'This question changed since you read it. Please read it again, then answer.',
    );
    this.name = 'QuestionChangedError';
  }
}
