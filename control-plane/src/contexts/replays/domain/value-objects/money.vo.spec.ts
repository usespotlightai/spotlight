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
