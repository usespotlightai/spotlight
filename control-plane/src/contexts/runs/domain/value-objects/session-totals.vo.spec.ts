import { Money } from '@runs/domain/value-objects/money.vo';
import { SessionTotals } from '@runs/domain/value-objects/session-totals.vo';
import { describe, expect, it } from 'vitest';

const before = SessionTotals.of(new Map([['session_1', Money.of(0.5, 'USD')]]));

describe('SessionTotals.spentSince', () => {
  it('counts only what a continued session added to its running total', () => {
    expect(before.spentSince('session_1', Money.of(0.75, 'USD'))).toEqual(
      Money.of(0.25, 'USD'),
    );
  });

  it('counts nothing where the total did not grow', () => {
    expect(before.spentSince('session_1', Money.of(0.5, 'USD'))).toEqual(
      Money.of(0, 'USD'),
    );
  });

  it('takes a total that is a rounding below the earlier one as the same', () => {
    expect(
      before.spentSince('session_1', Money.of(0.4999999999999, 'USD')),
    ).toEqual(Money.of(0, 'USD'));
  });

  it('counts the whole total of a session that no earlier run had', () => {
    expect(before.spentSince('session_2', Money.of(0.75, 'USD'))).toEqual(
      Money.of(0.75, 'USD'),
    );
    expect(
      SessionTotals.NONE.spentSince('session_1', Money.of(0.75, 'USD')),
    ).toEqual(Money.of(0.75, 'USD'));
  });

  it.each([
    ['is lower than before', Money.of(0.2, 'USD')],
    ['is in another currency', Money.of(0.75, 'EUR')],
  ])(
    'counts the whole total where it %s, as the harness started again',
    (_, total) => {
      expect(before.spentSince('session_1', total)).toEqual(total);
    },
  );

  it('keeps its totals when the map that it was made from changes', () => {
    const totals = new Map([['session_1', Money.of(0.5, 'USD')]]);
    const kept = SessionTotals.of(totals);

    totals.clear();

    expect(kept.spentSince('session_1', Money.of(0.75, 'USD'))).toEqual(
      Money.of(0.25, 'USD'),
    );
  });
});
