import type { Money } from '@replays/domain/value-objects/money.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SearchUnfundedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(left: Money, needed: Money, tasks: number) {
    super(
      `The search has ${left.amount.toFixed(2)} ${left.currency} left for candidates, and replaying another one on the ${tasks} tasks a comparison needs takes about ${needed.amount.toFixed(2)} ${needed.currency}; end the run`,
    );
    this.name = 'SearchUnfundedError';
  }
}
