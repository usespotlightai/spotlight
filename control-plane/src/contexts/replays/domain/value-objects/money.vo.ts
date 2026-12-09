import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';

export const MAX_CEILING = 1_000;

const countedIn = (currency: string): string => {
  const counted = currency.trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(counted)) {
    throw new InvalidMoneyError('must be in a three-letter currency');
  }

  return counted;
};

const MICROS = 1_000_000;

const MICROS_IN_A_CENT = 10_000;

const wholeParts = (parts: number, of: number): void => {
  if (
    !Number.isInteger(parts) ||
    !Number.isInteger(of) ||
    parts < 0 ||
    of <= 0
  ) {
    throw new InvalidMoneyError('must be split into whole parts');
  }
};

export class Money {
  private constructor(
    private readonly micros: number,
    readonly currency: string,
  ) {}

  get amount(): number {
    return this.micros / MICROS;
  }

  static of(amount: number, currency: string): Money {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new InvalidMoneyError('cannot be negative');
    }

    return new Money(Math.round(amount * MICROS), countedIn(currency));
  }

  static ceiling(amount: number, currency: string): Money {
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_CEILING) {
      throw new InvalidMoneyError(
        `ceiling must be above 0 and at most ${MAX_CEILING.toLocaleString('en-US')}`,
      );
    }

    return Money.of(amount, currency);
  }

  static none(currency: string): Money {
    return Money.of(0, currency);
  }

  sameCurrencyAs(other: Money): boolean {
    return this.currency === other.currency;
  }

  plus(other: Money): Money {
    if (!this.sameCurrencyAs(other)) {
      throw new InvalidMoneyError('can only be added in one currency');
    }

    return new Money(this.micros + other.micros, this.currency);
  }

  leftUnder(ceiling: Money): Money {
    if (!this.sameCurrencyAs(ceiling)) {
      throw new InvalidMoneyError('can only be compared in one currency');
    }

    return new Money(Math.max(0, ceiling.micros - this.micros), this.currency);
  }

  scaled(parts: number, of: number): Money {
    wholeParts(parts, of);

    return new Money(Math.floor((this.micros * parts) / of), this.currency);
  }

  // Scaled like scaled, but rounded up to the micro, so what is needed is never read short.
  scaledUp(parts: number, of: number): Money {
    wholeParts(parts, of);

    return new Money(Math.ceil((this.micros * parts) / of), this.currency);
  }

  // Up to the next whole cent, so a price that is already whole stays as it is.
  roundedUpToCent(): Money {
    return new Money(
      Math.ceil(this.micros / MICROS_IN_A_CENT) * MICROS_IN_A_CENT,
      this.currency,
    );
  }

  scaledCeiling(parts: number, of: number): Money {
    const scaled = this.scaled(parts, of);

    return scaled.amount > MAX_CEILING
      ? Money.ceiling(MAX_CEILING, this.currency)
      : scaled;
  }

  isWithin(ceiling: Money): boolean {
    return this.sameCurrencyAs(ceiling) && this.micros <= ceiling.micros;
  }

  meets(ceiling: Money): boolean {
    return this.sameCurrencyAs(ceiling) && this.micros >= ceiling.micros;
  }

  equals(other: Money): boolean {
    return this.micros === other.micros && this.currency === other.currency;
  }
}

/**
 * A ceiling Spotlight sizes, or proposes to a person, is the need rounded up
 * to a whole amount of its currency, as a person would write it, and never
 * more than a ceiling may be.
 */
export const wholeCeilingOf = (need: Money): Money =>
  Money.ceiling(
    Math.min(MAX_CEILING, Math.max(1, Math.ceil(need.amount - 1e-9))),
    need.currency,
  );
