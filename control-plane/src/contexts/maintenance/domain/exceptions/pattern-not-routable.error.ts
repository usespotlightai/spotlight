import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PatternNotRoutableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    // A reason that is a sentence ends with its own stop.
    super(`The pattern cannot be filed: ${reason.replace(/[.\s]+$/, '')}.`);
    this.name = 'PatternNotRoutableError';
  }
}
