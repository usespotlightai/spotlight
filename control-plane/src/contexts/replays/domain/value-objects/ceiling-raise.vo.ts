import {
  MAX_CEILING,
  Money,
  wholeCeilingOf,
} from '@replays/domain/value-objects/money.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';

export const RAISED_CEILINGS = ['search', 'replay_check'] as const;

export type RaisedCeiling = (typeof RAISED_CEILINGS)[number];

export interface CeilingRaisePrimitives {
  readonly ceiling: RaisedCeiling;
  readonly onStation: boolean;
  readonly from: number;
  readonly to: number;
  readonly currency: string;
}

// A written ceiling raised to what a refused start needs, rounded up to a whole amount, which a person approves by merging.
export class CeilingRaise {
  private constructor(
    readonly ceiling: RaisedCeiling,
    // True when the station's own search block writes the ceiling, not the line's.
    readonly onStation: boolean,
    readonly from: Money,
    readonly to: Money,
  ) {}

  // None when the need fits the written ceiling, or no ceiling may be that high.
  static of(input: {
    ceiling: RaisedCeiling;
    onStation: boolean;
    written: Money;
    needed: Money;
  }): CeilingRaise | null {
    const { written, needed } = input;

    if (!needed.sameCurrencyAs(written) || needed.amount > MAX_CEILING) {
      return null;
    }

    const to = wholeCeilingOf(needed);

    return to.amount > written.amount
      ? new CeilingRaise(input.ceiling, input.onStation, written, to)
      : null;
  }

  static rehydrate(primitives: CeilingRaisePrimitives): CeilingRaise {
    return new CeilingRaise(
      primitives.ceiling,
      primitives.onStation,
      Money.of(primitives.from, primitives.currency),
      Money.ceiling(primitives.to, primitives.currency),
    );
  }

  // The one that raises the ceiling further, so one pull request pays for both starts.
  static furthest(
    one: CeilingRaise | null,
    other: CeilingRaise | null,
  ): CeilingRaise | null {
    if (!one || !other) {
      return one ?? other;
    }

    return other.to.isWithin(one.to) ? one : other;
  }

  // The same raise from the ceiling the live config writes now, where it writes it; none once that pays for it or Spotlight sizes it.
  under(live: {
    readonly search: SearchPolicy | null;
    readonly threshold: ReplayThreshold | null;
  }): CeilingRaise | null {
    const written = this.ceiling === 'search' ? live.search : live.threshold;

    return written?.raiseTo(this.to) ?? null;
  }

  toPrimitives(): CeilingRaisePrimitives {
    return {
      ceiling: this.ceiling,
      onStation: this.onStation,
      from: this.from.amount,
      to: this.to.amount,
      currency: this.to.currency,
    };
  }
}
