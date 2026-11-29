import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ConfigChangeOutcomeVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(outcomeId: string) {
    super(
      `Config change outcome ${outcomeId} changed since you loaded it. Please reload and try again.`,
    );
    this.name = 'ConfigChangeOutcomeVersionConflictError';
  }
}
