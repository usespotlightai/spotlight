import { describe, expect, it } from 'vitest';

import { proposeLabel, searchRaiseNote } from '@/lib/ceiling-raise';

const RAISE = {
  ceiling: 'search' as const,
  to: { amount: 21, currency: 'USD' },
  proposed: null,
  failed: null,
};

describe('ceiling raise', () => {
  it('names the one action, with the amount the plan prices', () => {
    expect(proposeLabel(RAISE)).toBe('Propose $21');
  });

  it('says in one sentence what searches need', () => {
    expect(searchRaiseNote(RAISE)).toBe(
      'Searches require a spending limit of $21.',
    );
  });
});
