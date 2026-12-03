import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PatternNotRoutableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(
      `The pattern cannot be filed: ${/[.!?]$/.test(reason) ? reason : `${reason}.`}`,
    );
    this.name = 'PatternNotRoutableError';
  }
}
