import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class StartingPointHoldVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(holder: string) {
    super(
      `Starting point hold for ${holder} has changed. Reload and try again.`,
    );
    this.name = 'StartingPointHoldVersionConflictError';
  }
}
