import { signTestOf, upperTailOf } from '@replays/domain/services/sign-test';
import { describe, expect, it } from 'vitest';

describe('upperTailOf', () => {
  it('sums the binomial tail at one half exactly', () => {
    expect(upperTailOf(6, 6)).toBe(1 / 64);
    expect(upperTailOf(5, 5)).toBe(1 / 32);
    expect(upperTailOf(7, 8)).toBeCloseTo(9 / 256, 15);
    expect(upperTailOf(8, 9)).toBeCloseTo(10 / 512, 15);
    expect(upperTailOf(8, 10)).toBeCloseTo(56 / 1024, 15);
    expect(upperTailOf(15, 20)).toBeCloseTo(21_700 / 1_048_576, 15);
    expect(upperTailOf(60, 100)).toBeCloseTo(0.028443966820490392, 12);
  });

  it('is 1 at no wins and 0 past every task', () => {
    expect(upperTailOf(0, 0)).toBe(1);
    expect(upperTailOf(0, 7)).toBe(1);
    expect(upperTailOf(8, 7)).toBe(0);
  });
});

describe('signTestOf', () => {
  it('tests the wins among the non-tied tasks at alpha 0.05 split over the gated candidates', () => {
    expect(signTestOf({ wins: 6, losses: 0, ties: 3 }, 2)).toEqual({
      wins: 6,
      losses: 0,
      ties: 3,
      pValue: 1 / 64,
      candidates: 2,
      alpha: 0.025,
      passes: true,
    });
  });

  it('needs 5 of 5 alone, 6 of 6 or 8 of 9 beside a second candidate, and fails 7 of 8 there', () => {
    expect(signTestOf({ wins: 5, losses: 0, ties: 0 }, 1).passes).toBe(true);
    expect(signTestOf({ wins: 4, losses: 0, ties: 4 }, 1).passes).toBe(false);
    expect(signTestOf({ wins: 6, losses: 0, ties: 0 }, 2).passes).toBe(true);
    expect(signTestOf({ wins: 8, losses: 1, ties: 0 }, 2).passes).toBe(true);
    expect(signTestOf({ wins: 7, losses: 1, ties: 0 }, 2).passes).toBe(false);
    expect(signTestOf({ wins: 7, losses: 1, ties: 0 }, 1).passes).toBe(true);
  });

  it('counts a search that gated nobody as one candidate, and fails with nothing compared', () => {
    expect(signTestOf({ wins: 0, losses: 0, ties: 0 }, 0)).toMatchObject({
      candidates: 1,
      pValue: 1,
      passes: false,
    });
  });

  it('refuses counts that are not whole tasks', () => {
    expect(() => signTestOf({ wins: 1.5, losses: 0, ties: 0 }, 1)).toThrow(
      'whole task counts',
    );
  });
});
