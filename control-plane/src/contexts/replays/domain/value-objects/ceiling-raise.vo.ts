import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';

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

    const to = Money.ceiling(
      Math.max(1, Math.ceil(needed.amount - 1e-9)),
      needed.currency,
    );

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

  // The same raise from the ceiling written now; none once that one already reaches it.
  rebasedOn(written: Money): CeilingRaise | null {
    return written.sameCurrencyAs(this.to) && this.to.isWithin(written)
      ? null
      : new CeilingRaise(this.ceiling, this.onStation, written, this.to);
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
