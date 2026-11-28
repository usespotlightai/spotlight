import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class CorrectionPatternVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The correction pattern changed since you loaded it. Please reload and try again.',
    );
    this.name = 'CorrectionPatternVersionConflictError';
  }
}
