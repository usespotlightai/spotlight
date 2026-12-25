import { Money } from '@replays/domain/value-objects/money.vo';
import { plannedRunsCost } from '@replays/domain/value-objects/run-headroom';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

describe('plannedRunsCost', () => {
  it('plans runs at the dearer of two: the dearest run but the top tenth, or the mean and half as much again', () => {
    expect(plannedRunsCost({ perRun: usd(1), p90: usd(4) }, 10)).toEqual(
      usd(40),
    );
    expect(plannedRunsCost({ perRun: usd(1), p90: usd(1.2) }, 10)).toEqual(
      usd(15),
    );
  });
});
