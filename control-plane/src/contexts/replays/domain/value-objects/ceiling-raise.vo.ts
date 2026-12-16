import {
  MAX_CEILING,
  Money,
  wholeCeilingOf,
} from '@replays/domain/value-objects/money.vo';
import type { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';

// A search or replay_check block's ceiling, or the line's search month: its monthly_ceiling.
export const RAISED_CEILINGS = [
  'search',
  'replay_check',
  'search_month',
] as const;

export type RaisedCeiling = (typeof RAISED_CEILINGS)[number];

export interface CeilingRaisePrimitives {
  readonly ceiling: RaisedCeiling;
  readonly onStation: boolean;
  // Null when Spotlight sized it: the raise writes it.
  readonly from: number | null;
  readonly to: number;
  readonly currency: string;
}

// A written ceiling raised to what a refused start needs, rounded up to a whole amount, which a person approves by merging.
export class CeilingRaise {
  private constructor(
    readonly ceiling: RaisedCeiling,
    // True when the station's own search block writes the ceiling, not the line's.
    readonly onStation: boolean,
    // Null for a search month Spotlight sizes: the raise writes it.
    readonly from: Money | null,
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

  /**
   * The line's search month raised to hold what a paused calibration's judging lacks of it, rounded up to a whole
   * amount: a written monthly_ceiling raised, a sized one written. None once the written month holds it. A month has
   * no most, so the raise has none either.
   */
  static ofMonth(input: {
    written: Money | null;
    needed: Money;
  }): CeilingRaise | null {
    const { written, needed } = input;

    if (written && !needed.sameCurrencyAs(written)) {
      return null;
    }

    const to = Money.of(Math.ceil(needed.amount - 1e-9), needed.currency);

    return to.amount > 0 && (!written || to.amount > written.amount)
      ? new CeilingRaise('search_month', false, written, to)
      : null;
  }

  static rehydrate(primitives: CeilingRaisePrimitives): CeilingRaise {
    const { currency } = primitives;

    return new CeilingRaise(
      primitives.ceiling,
      primitives.onStation,
      primitives.from === null ? null : Money.of(primitives.from, currency),
      primitives.ceiling === 'search_month'
        ? Money.of(primitives.to, currency)
        : Money.ceiling(primitives.to, currency),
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
    switch (this.ceiling) {
      case 'search':
        return live.search?.raiseTo(this.to) ?? null;
      case 'replay_check':
        return live.threshold?.raiseTo(this.to) ?? null;
      case 'search_month':
        return live.search?.monthRaiseTo(this.to) ?? null;
    }
  }

  toPrimitives(): CeilingRaisePrimitives {
    return {
      ceiling: this.ceiling,
      onStation: this.onStation,
      from: this.from?.amount ?? null,
      to: this.to.amount,
      currency: this.to.currency,
    };
  }
}
