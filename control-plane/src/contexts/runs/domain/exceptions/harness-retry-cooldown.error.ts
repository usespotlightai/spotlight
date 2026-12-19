import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HarnessRetryCooldownError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(harness: string, until: Date) {
    super(
      `The last retry of ${harness} met the hold again. Please retry after ${until.toISOString()}.`,
    );
    this.name = 'HarnessRetryCooldownError';
  }
}
