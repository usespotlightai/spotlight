import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ReplayCheckUnconfiguredError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(lineKey: string) {
    super(
      `Add a replay_check block to line ${lineKey} with max_regressions, ceiling and currency.`,
    );
    this.name = 'ReplayCheckUnconfiguredError';
  }
}
