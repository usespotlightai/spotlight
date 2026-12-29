import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PatternVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The pattern has changed. Reload and try again.');
    this.name = 'PatternVersionConflictError';
  }
}
