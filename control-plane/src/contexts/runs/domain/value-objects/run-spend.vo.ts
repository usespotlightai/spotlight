import { Money } from '@runs/domain/value-objects/money.vo';
import {
  type AttemptReading,
  harnessCostAcross,
  meteredAcross,
  usageUnreadableIn,
} from '@runs/domain/value-objects/run-usage.vo';
import {
  type ModelUsage,
  runCostOf,
} from '@shared-kernel/domain/value-objects/model-usage.vo';

export interface SpendReading {
  readonly harness: Money | null;
  readonly metered: ModelUsage;
}

const meteredCostOf = (usage: ModelUsage): Money | null => {
  if (usage.calls === 0 || usage.unpriced > 0 || usage.costs.length !== 1) {
    return null;
  }

  const [cost] = usage.costs;

  return Money.of(cost.amount, cost.currency);
};

export type SpendAcross =
  | { readonly known: true; readonly spend: RunSpend }
  | { readonly known: false };

export class RunSpend {
  private constructor(
    readonly totalCost: Money | null,
    readonly meteredCost: Money | null,
  ) {}

  static across(every: readonly AttemptReading[]): SpendAcross {
    return usageUnreadableIn(every)
      ? { known: false }
      : {
          known: true,
          spend: RunSpend.of({
            harness: harnessCostAcross(every),
            metered: meteredAcross(every),
          }),
        };
  }

  static of(reading: SpendReading): RunSpend {
    const metered = meteredCostOf(reading.metered);
    const total = runCostOf(reading.harness, {
      calls: reading.metered.calls,
      cost: metered,
    });

    return new RunSpend(
      total && Money.of(total.amount, total.currency),
      metered,
    );
  }
}
