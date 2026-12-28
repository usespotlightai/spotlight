import type { Money } from '@runs/domain/value-objects/money.vo';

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
    return before &&
      before.currency === total.currency &&
      before.amount <= total.amount
      ? total.minus(before)
      : total;
  }
}
