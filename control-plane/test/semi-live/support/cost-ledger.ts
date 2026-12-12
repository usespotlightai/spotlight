/**
 * What every agent session of a semi-live run cost, against a hard cap. Each session gets a budget the cap still
 * leaves, less a margin for the overrun past its own budget a session may make before it stops. The margin grows to
 * the largest overrun seen, so the run passes the cap by at most one session's overrun beyond that.
 */
export interface Charge {
  readonly what: string;
  readonly usd: number;
  // The budget the session was given; null for a charge made without one.
  readonly budgetUsd: number | null;
}

const LEAST_OVERRUN_USD = 0.05;

export class CostCapReached extends Error {
  constructor(spent: number, cap: number, wanted: number) {
    super(
      `semi-live cost cap reached: spent $${spent.toFixed(2)} of $${cap.toFixed(2)}, the next session may cost up to $${wanted.toFixed(2)}`,
    );
  }
}

export class CostLedger {
  private readonly charges: Charge[] = [];

  constructor(readonly cap: number) {
    if (!Number.isFinite(cap) || cap <= 0) {
      throw new Error(
        `the cost cap must be a positive number of dollars, not ${cap}`,
      );
    }
  }

  get spent(): number {
    return this.charges.reduce((sum, each) => sum + each.usd, 0);
  }

  get left(): number {
    return Math.max(0, this.cap - this.spent);
  }

  get all(): readonly Charge[] {
    return [...this.charges];
  }

  // The most a session has run past its own budget so far, and never less than a few cents.
  get margin(): number {
    return this.charges.reduce(
      (most, each) =>
        each.budgetUsd === null
          ? most
          : Math.max(most, each.usd - each.budgetUsd),
      LEAST_OVERRUN_USD,
    );
  }

  /** The budget the next session may spend: its own limit, never more than the cap leaves; throws when that is too little. */
  budgetFor(limit: number, least: number): number {
    const budget = Math.min(limit, this.left - this.margin);

    if (budget < least) {
      throw new CostCapReached(this.spent, this.cap, least);
    }

    return budget;
  }

  charge(what: string, usd: number, budgetUsd: number | null = null): void {
    this.charges.push({ what, usd, budgetUsd });
  }
}
