/** What every agent session of a semi-live run cost, against a hard cap: the run stops before it can pass the cap. */
export interface Charge {
  readonly what: string;
  readonly usd: number;
}

const OVERRUN_USD = 0.05;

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

  /** The budget the next session may spend: its own limit, never more than the cap leaves; throws when that is too little. */
  budgetFor(limit: number, least: number): number {
    // A session may run a little past its own budget before it stops; a margin keeps the run under the cap.
    const budget = Math.min(limit, this.left - OVERRUN_USD);

    if (budget < least) {
      throw new CostCapReached(this.spent, this.cap, least);
    }

    return budget;
  }

  charge(what: string, usd: number): void {
    this.charges.push({ what, usd });
  }
}
