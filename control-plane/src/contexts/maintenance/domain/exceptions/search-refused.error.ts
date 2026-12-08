import { refusalReasonOf } from '@maintenance/domain/exceptions/refusal-reason';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

// The station refused the search a person asked for a pattern.
export class SearchRefusedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(reason: string) {
    super(`The station search cannot start: ${refusalReasonOf(reason)}`);
    this.name = 'SearchRefusedError';
  }
}
