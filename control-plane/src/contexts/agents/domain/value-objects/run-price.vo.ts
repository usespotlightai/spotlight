import {
  type MeteredCost,
  type ModelCost,
  runCostOf,
} from '@shared-kernel/domain/value-objects/model-usage.vo';

const CURRENCY = 'USD';

const dollarsOf = (cost: ModelCost | null): number =>
  cost?.currency === CURRENCY ? cost.amount : 0;

/** What a run cost in US dollars, as far as Spotlight knows. */
export class RunPrice {
  private readonly kind = 'run-price';

  private constructor(
    readonly dollars: number,
    // False when a part of it has no known price in US dollars.
    readonly complete: boolean,
  ) {}

  static of(harness: ModelCost | null, metered: MeteredCost): RunPrice {
    const whole = runCostOf(harness, metered);

    return whole?.currency === CURRENCY
      ? new RunPrice(whole.amount, true)
      : new RunPrice(dollarsOf(harness) + dollarsOf(metered.cost), false);
  }

  static get unknown(): RunPrice {
    return new RunPrice(0, false);
  }

  equals(other: RunPrice): boolean {
    return (
      other instanceof RunPrice &&
      this.dollars === other.dollars &&
      this.complete === other.complete
    );
  }
}
