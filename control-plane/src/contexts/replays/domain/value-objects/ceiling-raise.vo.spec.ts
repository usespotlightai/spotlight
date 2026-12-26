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

  it('raises a ceiling up to the highest there may be, and none past it', () => {
    expect(raiseOf(10, 1_000)?.to).toEqual(usd(1_000));
    expect(raiseOf(10, 1_000.01)).toBeNull();
  });

  it('is none where the live config no longer writes that ceiling', () => {
    const nothing = { search: null, threshold: null };
    const check = CeilingRaise.of({
      ceiling: 'replay_check',
      onStation: false,
      written: usd(10),
      needed: usd(20),
    });
    const month = CeilingRaise.ofMonth({ written: usd(10), needed: usd(20) });

    expect(check).not.toBeNull();
    expect(check?.under(nothing)).toBeNull();
    expect(month).not.toBeNull();
    expect(month?.under(nothing)).toBeNull();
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

  describe('of a search month', () => {
    const month = (written: number | null, needed: number) =>
      CeilingRaise.ofMonth({
        written: written === null ? null : usd(written),
        needed: usd(needed),
      });

    it('is written where Spotlight sized it, raised where a line wrote it, to a whole amount past the most another ceiling may be', () => {
      expect(month(null, 40.2)?.toPrimitives()).toEqual({
        ceiling: 'search_month',
        onStation: false,
        from: null,
        to: 41,
        currency: 'USD',
      });
      expect(month(40, 1_200.5)?.toPrimitives()).toMatchObject({
        from: 40,
        to: 1_201,
      });
      // One already whole stays as it is.
      expect(month(null, 40)?.to).toEqual(usd(40));
    });

    it('is none once the written month holds the need, for no need, or in another currency', () => {
      expect(month(41, 40.2)).toBeNull();
      expect(month(null, 0)).toBeNull();
      expect(
        CeilingRaise.ofMonth({
          written: usd(10),
          needed: Money.of(40, 'EUR'),
        }),
      ).toBeNull();
    });

    it('keeps what it is when stored, however high', () => {
      const raise = month(null, 1_200.5);

      expect(raise && CeilingRaise.rehydrate(raise.toPrimitives())).toEqual(
        raise,
      );
    });
  });

  it('pays for two starts with the one that raises further, the first when they are the same', () => {
    const [low, high, same] = [
      raiseOf(10, 20),
      raiseOf(10, 30),
      raiseOf(12, 30),
    ];

    expect(CeilingRaise.furthest(low, high)).toBe(high);
    expect(CeilingRaise.furthest(high, low)).toBe(high);
    expect(CeilingRaise.furthest(high, same)).toBe(high);
    expect(CeilingRaise.furthest(low, null)).toBe(low);
    expect(CeilingRaise.furthest(null, high)).toBe(high);
    expect(CeilingRaise.furthest(null, null)).toBeNull();
  });
});
