import { Money } from '@runs/domain/value-objects/money.vo';

// A stored total is rounded, so it can be a hair above the total that the harness reports again.
const ROUNDING = 1e-9;

/** What each harness session had cost by a point in time. A harness reports a session's cost as a running total, also when a later run continues the session. */
export class SessionTotals {
  private constructor(private readonly bySession: ReadonlyMap<string, Money>) {}

  static readonly NONE = new SessionTotals(new Map());

  static of(bySession: ReadonlyMap<string, Money>): SessionTotals {
    return new SessionTotals(new Map(bySession));
  }

  /** What a session cost since this point, from the running total that the harness reports now. */
  spentSince(session: string, total: Money): Money {
    const before = this.bySession.get(session);

    // A total below the earlier one, or in another currency, is a count that the harness started again.
    if (
      !before ||
      before.currency !== total.currency ||
      total.amount < before.amount - ROUNDING
    ) {
      return total;
    }

    return Money.of(Math.max(0, total.amount - before.amount), total.currency);
  }
}
