import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import { Money } from '@replays/domain/value-objects/money.vo';
import { runCostOf } from '@shared-kernel/domain/value-objects/model-usage.vo';

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

const sameMoney = (one: Money | null, other: Money | null): boolean =>
  one === null ? other === null : other !== null && one.equals(other);

export class MeteredUse {
  private constructor(
    readonly calls: number,
    readonly inputTokens: number,
    readonly outputTokens: number,
    readonly cost: Money | null,
  ) {}

  static readonly NONE = new MeteredUse(0, 0, 0, null);

  static of(input: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cost: Money | null;
  }): MeteredUse {
    if (![input.calls, input.inputTokens, input.outputTokens].every(counted)) {
      throw new InvalidReplayError(
        'metered calls and tokens must be whole numbers',
      );
    }
    if (
      input.calls === 0 &&
      (input.cost !== null || input.inputTokens > 0 || input.outputTokens > 0)
    ) {
      throw new InvalidReplayError('metered use needs a metered call');
    }

    return new MeteredUse(
      input.calls,
      input.inputTokens,
      input.outputTokens,
      input.cost,
    );
  }

  costWith(harness: Money | null): Money | null {
    const cost = runCostOf(harness, this);

    return cost && Money.of(cost.amount, cost.currency);
  }

  equals(other: MeteredUse): boolean {
    return (
      this.calls === other.calls &&
      this.inputTokens === other.inputTokens &&
      this.outputTokens === other.outputTokens &&
      sameMoney(this.cost, other.cost)
    );
  }
}
