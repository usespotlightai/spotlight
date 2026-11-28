import { Money } from '@runs/domain/value-objects/money.vo';
import type { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';

export interface AgentSpend {
  readonly spentCosts: readonly Money[];
  readonly unpricedCalls: number;
}

interface Spent {
  readonly costs: readonly Money[];
  readonly unpricedSessions: number;
  readonly called: boolean;
  readonly metered: ModelUsage;
}

const byCurrency = (costs: readonly Money[]): Money[] => {
  const summed = new Map<string, Money>();

  for (const cost of costs) {
    const existing = summed.get(cost.currency);
    summed.set(cost.currency, existing ? existing.plus(cost) : cost);
  }

  return [...summed.values()];
};

export const agentSpendOf = (spent: Spent): AgentSpend => {
  const accounted = spent.costs.length > 0 || spent.unpricedSessions > 0;

  return {
    spentCosts: byCurrency([
      ...spent.costs,
      ...spent.metered.costs.map((each) =>
        Money.of(each.amount, each.currency),
      ),
    ]),
    unpricedCalls:
      spent.unpricedSessions +
      (spent.called && !accounted ? 1 : 0) +
      spent.metered.unpriced,
  };
};
