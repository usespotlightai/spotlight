import { InvalidModelUsageError } from '@shared-kernel/domain/exceptions/invalid-model-usage.error';

export interface ModelCall {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cost: ModelCost | null;
}

export interface ModelCost {
  readonly amount: number;
  readonly currency: string;
}

const counted = (value: number): boolean =>
  Number.isFinite(value) && value >= 0;

const CURRENCY = /^[A-Z]{3}$/;

const MICROS = 1_000_000;

const inMicros = (amount: number): number =>
  Math.round(amount * MICROS) / MICROS;

export const isCostAmount = (amount: number): boolean => counted(amount);

export const isCurrency = (currency: string): boolean =>
  CURRENCY.test(currency);

export const isModelCost = (cost: ModelCost): boolean =>
  isCostAmount(cost.amount) && isCurrency(cost.currency);

export interface MeteredCost {
  readonly calls: number;
  readonly cost: ModelCost | null;
}

export const runCostOf = (
  harness: ModelCost | null,
  metered: MeteredCost,
): ModelCost | null => {
  if (metered.calls === 0) {
    return harness;
  }

  const { cost } = metered;

  return harness && cost && cost.currency === harness.currency
    ? {
        amount: inMicros(harness.amount + cost.amount),
        currency: harness.currency,
      }
    : null;
};

const costing = (
  costs: readonly ModelCost[],
  cost: ModelCost,
): readonly ModelCost[] =>
  costs.some((each) => each.currency === cost.currency)
    ? costs.map((each) =>
        each.currency === cost.currency
          ? {
              amount: inMicros(each.amount + cost.amount),
              currency: each.currency,
            }
          : each,
      )
    : [...costs, { ...cost }];

export class ModelUsage {
  private constructor(
    readonly calls: number,
    readonly inputTokens: number,
    readonly outputTokens: number,
    readonly costs: readonly ModelCost[],
    readonly unpriced: number,
  ) {}

  static none(): ModelUsage {
    return new ModelUsage(0, 0, 0, [], 0);
  }

  static rehydrate(input: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costs: readonly ModelCost[];
    unpriced: number;
  }): ModelUsage {
    const currencies = input.costs.map((each) => each.currency);

    if (
      ![
        input.calls,
        input.inputTokens,
        input.outputTokens,
        input.unpriced,
      ].every(counted) ||
      input.unpriced > input.calls ||
      !input.costs.every(isModelCost) ||
      new Set(currencies).size !== currencies.length
    ) {
      throw new InvalidModelUsageError(
        'must have non-negative amounts, one per currency',
      );
    }

    return new ModelUsage(
      input.calls,
      input.inputTokens,
      input.outputTokens,
      input.costs.map((each) => ({ ...each })),
      input.unpriced,
    );
  }

  with(call: ModelCall | null): ModelUsage {
    if (!call) {
      return this;
    }
    if (call.cost && !isModelCost(call.cost)) {
      throw new InvalidModelUsageError(
        'must have a non-negative price in a three-letter currency',
      );
    }

    const known = (value: number | null): number =>
      value !== null && counted(value) ? value : 0;

    return new ModelUsage(
      this.calls + 1,
      this.inputTokens + known(call.inputTokens),
      this.outputTokens + known(call.outputTokens),
      call.cost ? costing(this.costs, call.cost) : this.costs,
      this.unpriced + (call.cost === null ? 1 : 0),
    );
  }

  plus(other: ModelUsage): ModelUsage {
    return new ModelUsage(
      this.calls + other.calls,
      this.inputTokens + other.inputTokens,
      this.outputTokens + other.outputTokens,
      other.costs.reduce(costing, this.costs),
      this.unpriced + other.unpriced,
    );
  }

  equals(other: ModelUsage): boolean {
    return (
      this.calls === other.calls &&
      this.inputTokens === other.inputTokens &&
      this.outputTokens === other.outputTokens &&
      this.unpriced === other.unpriced &&
      this.costs.length === other.costs.length &&
      this.costs.every((each) =>
        other.costs.some(
          (theirs) =>
            theirs.currency === each.currency && theirs.amount === each.amount,
        ),
      )
    );
  }
}
