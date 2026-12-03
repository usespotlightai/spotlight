import { InvalidReplayError } from '@replays/domain/exceptions/invalid-replay.error';
import type { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';

type Count = number | null;

export interface TokenCounts {
  readonly input: Count;
  readonly output: Count;
  readonly cacheRead: Count;
  readonly cacheWrite: Count;
}

interface Measured {
  readonly ms: number | null;
  readonly steps: number | null;
  readonly errors: number | null;
  readonly changedLines: number | null;
  readonly tokens: TokenCounts;
}

const counted = (count: Count): boolean =>
  count === null || (Number.isSafeInteger(count) && count >= 0);

export class EntryMeasures {
  private constructor(
    readonly ms: number | null,
    readonly steps: number | null,
    readonly errors: number | null,
    readonly changedLines: number | null,
    readonly harnessCost: Money | null,
    readonly metered: MeteredUse,
    readonly runSpent: ModelSpent | null,
    readonly tokens: TokenCounts,
  ) {}

  static of(
    input: Measured & {
      harnessCost: Money | null;
      metered: MeteredUse;
      runSpent: ModelSpent | null;
    },
  ): EntryMeasures {
    if (input.ms !== null && !(Number.isFinite(input.ms) && input.ms >= 0)) {
      throw new InvalidReplayError('run duration cannot be negative');
    }
    if (input.steps !== null && !counted(input.steps)) {
      throw new InvalidReplayError('run steps must be a whole number');
    }
    if (input.errors !== null && !counted(input.errors)) {
      throw new InvalidReplayError('run errors must be a whole number');
    }
    if (input.changedLines !== null && !counted(input.changedLines)) {
      throw new InvalidReplayError('run changed lines must be a whole number');
    }
    if (
      ![
        input.tokens.input,
        input.tokens.output,
        input.tokens.cacheRead,
        input.tokens.cacheWrite,
      ].every(counted)
    ) {
      throw new InvalidReplayError('run tokens must be whole numbers');
    }
    if (input.runSpent === null && input.metered.calls > 0) {
      throw new InvalidReplayError(
        'a run with metered calls must say what it spent',
      );
    }

    return new EntryMeasures(
      input.ms,
      input.steps,
      input.errors,
      input.changedLines,
      input.harnessCost,
      input.metered,
      input.runSpent,
      input.tokens,
    );
  }

  get spent(): ModelSpent {
    if (this.runSpent) {
      return this.runSpent;
    }
    if (this.harnessCost) {
      return ModelSpent.of([this.harnessCost], 0);
    }

    return ModelSpent.of([], this.countedTokens.length > 0 ? 1 : 0);
  }

  get totalCost(): Money | null {
    return this.metered.costWith(this.harnessCost);
  }

  get countedTokens(): readonly number[] {
    return [
      this.tokens.input,
      this.tokens.output,
      this.tokens.cacheRead,
      this.tokens.cacheWrite,
    ].filter((each) => each !== null);
  }

  equals(other: EntryMeasures): boolean {
    return (
      this.ms === other.ms &&
      this.steps === other.steps &&
      this.errors === other.errors &&
      this.changedLines === other.changedLines &&
      (this.harnessCost === null
        ? other.harnessCost === null
        : other.harnessCost !== null &&
          this.harnessCost.equals(other.harnessCost)) &&
      this.metered.equals(other.metered) &&
      (this.runSpent === null
        ? other.runSpent === null
        : other.runSpent !== null && this.runSpent.equals(other.runSpent)) &&
      this.tokens.input === other.tokens.input &&
      this.tokens.output === other.tokens.output &&
      this.tokens.cacheRead === other.tokens.cacheRead &&
      this.tokens.cacheWrite === other.tokens.cacheWrite
    );
  }
}
