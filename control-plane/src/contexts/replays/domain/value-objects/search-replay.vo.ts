import type { ReplayCharge } from '@replays/domain/services/replay-charge';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const isCount = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

// ceiling: what the search funded the replay with when it planned it; null where it is set when the replay starts.
// measured: the runs whose spend was measured, which prices a run of it.
export class SearchReplay {
  private constructor(
    readonly replayId: ReplayId,
    readonly started: boolean,
    readonly end: ReplayEndState | null,
    readonly spent: Money | null,
    readonly unpriced: number,
    readonly measured: number,
    readonly ceiling: Money | null,
  ) {}

  static planned(
    replayId: ReplayId,
    ceiling: Money | null = null,
  ): SearchReplay {
    return new SearchReplay(replayId, false, null, null, 0, 0, ceiling);
  }

  static rehydrate(input: {
    replayId: ReplayId;
    started: boolean;
    end: ReplayEndState | null;
    spent: Money | null;
    unpriced: number;
    measured: number;
    ceiling: Money | null;
  }): SearchReplay {
    if ((input.end === null) !== (input.spent === null)) {
      throw new InconsistentStateError(
        'search replay',
        'knows what it spent when, and only when, it ended',
      );
    }
    if (!isCount(input.unpriced) || !isCount(input.measured)) {
      throw new InconsistentStateError(
        'search replay',
        `counts ${input.unpriced} unpriced and ${input.measured} measured runs, not counts`,
      );
    }

    return new SearchReplay(
      input.replayId,
      input.started || input.end !== null,
      input.end,
      input.spent,
      input.unpriced,
      input.measured,
      input.ceiling,
    );
  }

  get awaitsStart(): boolean {
    return !this.started && this.end === null;
  }

  get hasEnded(): boolean {
    return this.end !== null;
  }

  get hasFinished(): boolean {
    return this.end === 'finished';
  }

  // A run of it as it measured, an unpriced run at the planned price; null until it measured one.
  perRunAt(planned: Money): Money | null {
    const { spent, measured, unpriced } = this;
    const observed =
      spent && measured > 0 && spent.sameCurrencyAs(planned)
        ? spent.plus(planned.scaled(unpriced, 1)).scaled(1, measured)
        : null;

    return observed && observed.amount > 0 ? observed : null;
  }

  is(replayId: ReplayId): boolean {
    return this.replayId.equals(replayId);
  }

  asStarted(): SearchReplay {
    return this.started ? this : this.with({ started: true });
  }

  endedAs(end: ReplayEndState, charge: ReplayCharge): SearchReplay {
    return this.end === null
      ? this.with({
          started: true,
          end,
          spent: charge.spent,
          unpriced: charge.unpriced,
          measured: charge.measured ?? this.measured,
        })
      : this.spentAs(charge);
  }

  spentAs(charge: ReplayCharge): SearchReplay {
    const recorded = this.spent;

    if (
      this.end === null ||
      recorded === null ||
      !recorded.sameCurrencyAs(charge.spent) ||
      (charge.spent.isWithin(recorded) &&
        charge.unpriced <= this.unpriced &&
        (charge.measured ?? 0) <= this.measured)
    ) {
      return this;
    }

    return this.with({
      started: true,
      spent: charge.spent,
      unpriced: charge.unpriced,
      measured: Math.max(this.measured, charge.measured ?? 0),
    });
  }

  // Funded with this ceiling from now on.
  sizedTo(ceiling: Money): SearchReplay {
    return new SearchReplay(
      this.replayId,
      this.started,
      this.end,
      this.spent,
      this.unpriced,
      this.measured,
      ceiling,
    );
  }

  equals(other: SearchReplay): boolean {
    return (
      this.replayId.equals(other.replayId) &&
      this.started === other.started &&
      this.end === other.end &&
      this.unpriced === other.unpriced &&
      this.measured === other.measured &&
      sameMoney(this.spent, other.spent) &&
      sameMoney(this.ceiling, other.ceiling)
    );
  }

  private with(
    part: Partial<
      Pick<SearchReplay, 'started' | 'end' | 'spent' | 'unpriced' | 'measured'>
    >,
  ): SearchReplay {
    return new SearchReplay(
      this.replayId,
      part.started ?? this.started,
      part.end ?? this.end,
      part.spent ?? this.spent,
      part.unpriced ?? this.unpriced,
      part.measured ?? this.measured,
      this.ceiling,
    );
  }
}

const sameMoney = (one: Money | null, other: Money | null): boolean =>
  one === null ? other === null : other !== null && one.equals(other);
