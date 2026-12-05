import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class KeptServersVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(
      `The kept servers of ${key} changed since you loaded them. Please reload and try again.`,
    );
    this.name = 'KeptServersVersionConflictError';
  }
}
