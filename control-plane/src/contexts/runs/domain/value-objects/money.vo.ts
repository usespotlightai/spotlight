import { InvalidMoneyError } from '@runs/domain/exceptions/invalid-money.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const CURRENCY = /^[A-Z]{3}$/;

const codeOf = (currency: string): string => currency.trim().toUpperCase();

export class Money {
  private constructor(
    readonly amount: number,
    readonly currency: string,
  ) {}

  static of(amount: number, currency: string): Money {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new InvalidMoneyError('must be a positive amount');
    }

    const counted = codeOf(currency);

    if (!CURRENCY.test(counted)) {
      throw new InvalidMoneyError('must name its currency as an ISO 4217 code');
    }

    return new Money(amount, counted);
  }

  static maybe(
    amount: number | null | undefined,
    currency: string | null | undefined,
  ): Money | null {
    return amount === null || amount === undefined || !nonEmpty(currency)
      ? null
      : Money.of(amount, currency);
  }

  static isCurrency(currency: string): boolean {
    return CURRENCY.test(codeOf(currency));
  }

  plus(other: Money): Money {
    if (this.currency !== other.currency) {
      throw new InvalidMoneyError('cannot be added across currencies');
    }

    return new Money(this.amount + other.amount, this.currency);
  }

  minus(other: Money): Money {
    if (this.currency !== other.currency) {
      throw new InvalidMoneyError('cannot be subtracted across currencies');
    }

    return Money.of(this.amount - other.amount, this.currency);
  }

  equals(other: Money): boolean {
    return this.amount === other.amount && this.currency === other.currency;
  }
}
