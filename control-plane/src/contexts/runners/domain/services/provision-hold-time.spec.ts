import { provisionHoldMs } from '@runners/domain/services/provision-hold-time';
import { describe, expect, it } from 'vitest';

describe('provisionHoldMs', () => {
  it('doubles from 5 seconds with each 429 in a row, up to a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 40].map((n) => provisionHoldMs(null, n))).toEqual(
      [5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000],
    );
  });

  it('waits as long as Retry-After says', () => {
    expect(provisionHoldMs(30_000, 1)).toBe(30_000);
  });

  it('keeps Retry-After between 1 second and 10 minutes', () => {
    expect(provisionHoldMs(0, 3)).toBe(1_000);
    expect(provisionHoldMs(86_400_000, 1)).toBe(600_000);
  });
});
