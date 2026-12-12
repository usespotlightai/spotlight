import { InvalidApiQuotaError } from '@github/domain/exceptions/invalid-api-quota.error';
import { ApiQuota } from '@github/domain/value-objects/api-quota.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-12T00:20:00.000Z');
const RESET = new Date('2026-12-12T01:00:00.000Z');

const left = (remaining: number) =>
  ApiQuota.of({ limit: 5_000, remaining, resetsAt: RESET });

describe('GitHub’s hourly allowance for an installation', () => {
  it('keeps a fifth of the hour’s calls for live work, which background reads never spend', () => {
    expect(left(5_000).kept).toBe(1_000);
    expect(left(1_001).sparesBackground(NOW)).toBe(true);
    expect(left(1_000).sparesBackground(NOW)).toBe(false);
    expect(left(0).sparesBackground(NOW)).toBe(false);
  });

  it('spares background reads again once it resets', () => {
    expect(left(0).sparesBackground(RESET)).toBe(true);
  });

  it('is spent, for live calls too, only with no call left before it resets', () => {
    expect(left(0).spent(NOW)).toBe(true);
    expect(left(1).spent(NOW)).toBe(false);
    expect(left(0).spent(RESET)).toBe(false);
  });

  it('believes the fewer calls left within an hour, whatever order the answers came in, and a later hour over an earlier', () => {
    const later = ApiQuota.of({
      limit: 5_000,
      remaining: 4_900,
      resetsAt: new Date('2026-12-12T02:00:00.000Z'),
    });

    expect(left(2_000).heardBeside(left(1_500)).remaining).toBe(1_500);
    expect(left(1_500).heardBeside(left(2_000)).remaining).toBe(1_500);
    expect(later.heardBeside(left(10))).toBe(later);
    expect(left(10).heardBeside(later)).toBe(later);
    expect(left(10).heardBeside(null).remaining).toBe(10);
  });

  it('is no quota with calls that are not a count', () => {
    expect(() =>
      ApiQuota.of({ limit: 5_000, remaining: -1, resetsAt: RESET }),
    ).toThrow(InvalidApiQuotaError);
    expect(() =>
      ApiQuota.of({ limit: 5_000, remaining: 1.5, resetsAt: RESET }),
    ).toThrow(InvalidApiQuotaError);
  });
});
