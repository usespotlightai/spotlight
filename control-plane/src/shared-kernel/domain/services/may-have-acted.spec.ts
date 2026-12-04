import { mayHaveActed } from '@shared-kernel/domain/services/may-have-acted';
import { describe, expect, it } from 'vitest';

describe('mayHaveActed', () => {
  it('holds for a call that got no answer', () => {
    expect(mayHaveActed(null)).toBe(true);
  });

  it('holds for a server error other than 503', () => {
    expect([500, 502, 504].map(mayHaveActed)).toEqual([true, true, true]);
  });

  it('does not hold for 503, a client error or a success', () => {
    expect([503, 400, 422, 429, 200].map(mayHaveActed)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});
