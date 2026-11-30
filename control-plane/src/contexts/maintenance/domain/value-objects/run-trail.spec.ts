import { addedCosts } from '@maintenance/domain/value-objects/run-trail';
import { describe, expect, it } from 'vitest';

describe('adding costs', () => {
  it('adds costs of one currency to the micro unit', () => {
    expect(
      addedCosts([
        { amount: 0.1, currency: 'USD' },
        { amount: 0.2, currency: 'USD' },
      ]),
    ).toEqual({ amount: 0.3, currency: 'USD' });
  });

  it('knows no cost when one is unknown, the currencies differ or the sum is not finite', () => {
    expect(addedCosts([{ amount: 1, currency: 'USD' }, null])).toBeNull();
    expect(
      addedCosts([
        { amount: 1, currency: 'USD' },
        { amount: 1, currency: 'EUR' },
      ]),
    ).toBeNull();
    expect(
      addedCosts([
        { amount: Number.MAX_VALUE, currency: 'USD' },
        { amount: Number.MAX_VALUE, currency: 'USD' },
      ]),
    ).toBeNull();
  });
});
