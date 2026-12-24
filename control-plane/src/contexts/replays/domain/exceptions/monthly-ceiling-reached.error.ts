import type { SpendPool } from '@replays/domain/services/search-month';
import type { Money } from '@replays/domain/value-objects/money.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class MonthlyCeilingReachedError extends DomainError {
  readonly kind = 'conflict' as const;

  // What the pool committed when the search did not fit, what it holds, and the search's own ceiling.
  constructor(
    lineId: LineId,
    readonly pool: SpendPool,
    readonly committed: Money,
    readonly ceiling: Money,
    readonly planned: Money,
    // Whether it would have fitted once the second judgings under way have their verdicts.
    readonly fitsOnceJudged = false,
  ) {
    super(
      `Line ${lineId.value} has no room left in the monthly ${pool} ceiling of its search policy.`,
    );
    this.name = 'MonthlyCeilingReachedError';
  }
}
