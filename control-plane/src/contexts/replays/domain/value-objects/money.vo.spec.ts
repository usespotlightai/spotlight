import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

describe('Money rounded up (R9)', () => {
  it('keeps a whole cent and rounds anything above it up to the next', () => {
    expect(usd(3).roundedUpToCent()).toEqual(usd(3));
    expect(usd(3.000001).roundedUpToCent()).toEqual(usd(3.01));
    expect(usd(3.009999).roundedUpToCent()).toEqual(usd(3.01));
    expect(usd(0).roundedUpToCent()).toEqual(usd(0));
  });

  it('scales up exactly, where a float product would read a hair over', () => {
    // 0.4 × 1.5 × 5 is 3.0000000000000004 in floating point.
    expect(usd(0.4).scaledUp(3 * 5, 2)).toEqual(usd(3));
    expect(
      usd(0.4)
        .scaledUp(3 * 5, 2)
        .roundedUpToCent(),
    ).toEqual(usd(3));
    expect(Money.of(0.000001, 'USD').scaledUp(1, 3)).toEqual(
      Money.of(0.000001, 'USD'),
    );
    expect(usd(1).scaled(1, 3)).toEqual(usd(0.333333));
    expect(usd(1).scaledUp(1, 3)).toEqual(usd(0.333334));
  });
});

describe('what Money refuses', () => {
  it.each([-0.01, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses an amount of %s',
    (amount) => {
      expect(() => usd(amount)).toThrow(InvalidMoneyError);
    },
  );

  it.each([0, -1, 1_000.01, Number.NaN])(
    'refuses a ceiling of %s',
    (amount) => {
      expect(() => Money.ceiling(amount, 'USD')).toThrow(InvalidMoneyError);
    },
  );

  it.each([
    [0.5, 2],
    [1, 2.5],
    [-1, 2],
    [1, 0],
    [1, -2],
  ])('refuses to be split into %s parts of %s', (parts, of) => {
    expect(() => usd(3).scaled(parts, of)).toThrow(InvalidMoneyError);
    expect(() => usd(3).scaledUp(parts, of)).toThrow(InvalidMoneyError);
  });

  it('refuses to add or compare two currencies, and is within no ceiling of another', () => {
    const euros = Money.of(5, 'EUR');

    expect(() => usd(1).plus(euros)).toThrow(InvalidMoneyError);
    expect(() => usd(1).leftUnder(euros)).toThrow(InvalidMoneyError);
    expect(usd(1).isWithin(euros)).toBe(false);
    expect(euros.meets(usd(1))).toBe(false);
  });
});

describe('a ceiling scaled to a part', () => {
  it('stays at the highest ceiling', () => {
    expect(usd(900).scaledCeiling(3, 2)).toEqual(usd(1_000));
    expect(usd(900).scaledCeiling(1, 2)).toEqual(usd(450));
  });
});
