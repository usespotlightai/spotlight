import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoLeftCandidateError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The search left no candidate to a person.');
    this.name = 'NoLeftCandidateError';
  }
}
