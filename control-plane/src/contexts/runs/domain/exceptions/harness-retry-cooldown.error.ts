import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class HarnessRetryCooldownError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(harness: string, until: Date) {
    super(
      `${harness} is still on hold. Try again after ${until.toISOString()}.`,
    );
    this.name = 'HarnessRetryCooldownError';
  }
}
