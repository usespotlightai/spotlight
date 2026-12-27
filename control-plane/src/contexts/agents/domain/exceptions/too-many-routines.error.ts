import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TooManyRoutinesError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(most: number) {
    super(
      `An agent can have ${most} routines and follow-ups. Please cancel one first.`,
    );
    this.name = 'TooManyRoutinesError';
  }
}
