import { refusalReasonOf } from '@maintenance/domain/exceptions/refusal-reason';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PatternNotRoutableError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(`The pattern cannot be filed: ${refusalReasonOf(reason)}`);
    this.name = 'PatternNotRoutableError';
  }
}
