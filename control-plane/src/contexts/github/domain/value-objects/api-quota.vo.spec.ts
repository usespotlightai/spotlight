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

  it('is no quota with calls that are not a count', () => {
    expect(() =>
      ApiQuota.of({ limit: 5_000, remaining: -1, resetsAt: RESET }),
    ).toThrow(InvalidApiQuotaError);
    expect(() =>
      ApiQuota.of({ limit: 5_000, remaining: 1.5, resetsAt: RESET }),
    ).toThrow(InvalidApiQuotaError);
  });
});
