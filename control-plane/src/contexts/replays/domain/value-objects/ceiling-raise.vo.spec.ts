import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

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

  it('is based again on the ceiling written now, and is gone once that reaches it', () => {
    const raise = raiseOf(10, 20.3);

    expect(raise?.rebasedOn(usd(15))?.from).toEqual(usd(15));
    expect(raise?.rebasedOn(usd(15))?.to).toEqual(usd(21));
    expect(raise?.rebasedOn(usd(21))).toBeNull();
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
