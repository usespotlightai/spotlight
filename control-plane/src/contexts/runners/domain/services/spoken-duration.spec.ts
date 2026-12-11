import { spokenDuration } from '@runners/domain/services/spoken-duration';
import { describe, expect, it } from 'vitest';

describe('spokenDuration', () => {
  it('says whole hours in hours and the rest in whole minutes', () => {
    expect(spokenDuration(15 * 60_000)).toBe('15 minutes');
    expect(spokenDuration(60_000)).toBe('1 minute');
    expect(spokenDuration(60 * 60_000)).toBe('1 hour');
    expect(spokenDuration(24 * 60 * 60_000)).toBe('24 hours');
    expect(spokenDuration(90 * 60_000)).toBe('90 minutes');
  });

  it('refuses a duration it cannot say exactly', () => {
    expect(() => spokenDuration(90_000)).toThrow(RangeError);
    expect(() => spokenDuration(0)).toThrow(RangeError);
    expect(() => spokenDuration(-60_000)).toThrow(RangeError);
    expect(() => spokenDuration(1.5 * 60_000 + 0.5)).toThrow(RangeError);
  });
});
