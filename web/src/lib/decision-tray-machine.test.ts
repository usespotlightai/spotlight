import { describe, expect, it } from 'vitest';

import {
  freshIn,
  NO_CHOICE,
  shownIn,
  type TrayChoice,
  trayChoiceMachine,
} from '@/lib/decision-tray-machine';

const chose = (known: readonly string[], at: string | null): TrayChoice => ({
  known: new Set(known),
  at,
});

describe('trayChoiceMachine', () => {
  it('shows a decision that arrives', () => {
    expect(
      trayChoiceMachine(chose(['a'], 'a'), {
        type: 'arrived',
        ids: ['a', 'b'],
      }),
    ).toEqual(chose(['a', 'b'], 'b'));
  });

  it('forgets a decision that left, and keeps the one shown', () => {
    expect(
      trayChoiceMachine(chose(['a', 'b'], 'b'), {
        type: 'arrived',
        ids: ['b'],
      }),
    ).toEqual(chose(['b'], 'b'));
  });

  it('refuses an arrival that changes nothing', () => {
    const choice = chose(['a', 'b'], 'a');

    expect(
      trayChoiceMachine(choice, { type: 'arrived', ids: ['b', 'a'] }),
    ).toBe(choice);
  });

  it('shows the decision the person picks', () => {
    expect(
      trayChoiceMachine(chose(['a', 'b'], 'a'), { type: 'shown', id: 'b' }),
    ).toEqual(chose(['a', 'b'], 'b'));
  });

  it('refuses to show the decision already shown', () => {
    const choice = chose(['a'], 'a');

    expect(trayChoiceMachine(choice, { type: 'shown', id: 'a' })).toBe(choice);
  });
});

describe('shownIn', () => {
  it('shows a decision that is not known yet first', () => {
    expect(freshIn(chose(['a'], 'a'), ['a', 'b'])).toBe('b');
    expect(shownIn(chose(['a'], 'a'), ['a', 'b'])).toBe('b');
  });

  it('shows the chosen decision while it is there', () => {
    expect(shownIn(chose(['a', 'b'], 'b'), ['a', 'b'])).toBe('b');
  });

  it('falls back to the first decision once the chosen one left', () => {
    expect(shownIn(chose(['a', 'b'], 'c'), ['a', 'b'])).toBe('a');
  });

  it('shows nothing without decisions', () => {
    expect(shownIn(NO_CHOICE, [])).toBeNull();
  });
});
