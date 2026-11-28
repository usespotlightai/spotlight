import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class CorrectionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The correction changed since you loaded it. Please reload and try again.',
    );
    this.name = 'CorrectionVersionConflictError';
  }
}
