import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const POLICY = {
  enabled: true,
  monthlyCeiling: null,
  currency: 'USD',
  periodMilliseconds: 1,
  onAlert: true,
  cooldownMilliseconds: 1,
  agent: null,
  iterations: null,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
};

const raiseOf = (written: number, needed: number) =>
  CeilingRaise.of({
    ceiling: 'search',
    onStation: false,
    written: usd(written),
    needed: usd(needed),
  });

describe('CeilingRaise', () => {
  it('raises a written ceiling to what the start needs, rounded up to a whole amount (Test F D: 20.30 under 10)', () => {
    const raise = raiseOf(10, 20.3);

    expect(raise?.from).toEqual(usd(10));
    expect(raise?.to).toEqual(usd(21));
  });

  it('raises nothing when the need fits the written ceiling once rounded', () => {
    expect(raiseOf(21, 20.3)).toBeNull();
    expect(raiseOf(10, 9.5)).toBeNull();
  });

  it('raises nothing past the most a ceiling may be, or in another currency', () => {
    expect(raiseOf(10, 1000.5)).toBeNull();
    expect(
      CeilingRaise.of({
        ceiling: 'replay_check',
        onStation: false,
        written: usd(10),
        needed: Money.of(30, 'EUR'),
      }),
    ).toBeNull();
  });

  it('is raised again from the ceiling the live config writes now, where it writes it, and is gone once that pays for it or is sized', () => {
    const raise = raiseOf(10, 20.3);
    const policy = (ceiling: number, sized = false, onStation = true) =>
      SearchPolicy.of({
        ...POLICY,
        ceiling,
        ceilingSized: sized,
        ceilingOnStation: onStation,
      });
    const again = raise?.under({ search: policy(15), threshold: null });

    expect(again?.from).toEqual(usd(15));
    expect(again?.to).toEqual(usd(21));
    expect(again?.onStation).toBe(true);
    expect(raise?.under({ search: policy(21), threshold: null })).toBeNull();
    expect(
      raise?.under({ search: policy(15, true), threshold: null }),
    ).toBeNull();
    expect(raise?.under({ search: null, threshold: null })).toBeNull();
  });

  it('keeps what it is when stored', () => {
    const raise = CeilingRaise.of({
      ceiling: 'search',
      onStation: true,
      written: usd(10),
      needed: usd(20.3),
    });

    expect(raise && CeilingRaise.rehydrate(raise.toPrimitives())).toEqual(
      raise,
    );
  });
});
