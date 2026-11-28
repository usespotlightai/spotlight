import { InvalidOutcomeError } from '@insights/domain/exceptions/invalid-outcome.error';
import type { Money } from '@insights/domain/value-objects/run-usage.vo';

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

export class MeteredSpend {
  private constructor(
    readonly calls: number,
    readonly inputTokens: number,
    readonly outputTokens: number,
    readonly cost: Money | null,
  ) {}

  static readonly NONE = new MeteredSpend(0, 0, 0, null);

  static of(input: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cost: Money | null;
  }): MeteredSpend {
    const { cost } = input;

    if (![input.calls, input.inputTokens, input.outputTokens].every(counted)) {
      throw new InvalidOutcomeError(
        'metered usage needs whole numbers of calls and tokens',
      );
    }
    if (
      input.calls === 0 &&
      (cost !== null || input.inputTokens > 0 || input.outputTokens > 0)
    ) {
      throw new InvalidOutcomeError(
        'metered tokens and cost need a metered call',
      );
    }
    if (cost !== null && !(cost.amount >= 0)) {
      throw new InvalidOutcomeError('metered cost cannot be negative');
    }

    return new MeteredSpend(
      input.calls,
      input.inputTokens,
      input.outputTokens,
      cost && { ...cost },
    );
  }
}
