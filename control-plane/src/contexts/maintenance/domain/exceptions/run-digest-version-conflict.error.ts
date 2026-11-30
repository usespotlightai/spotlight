import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class RunDigestVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'The run digest changed since you loaded it. Please reload and try again.',
    );
    this.name = 'RunDigestVersionConflictError';
  }
}
