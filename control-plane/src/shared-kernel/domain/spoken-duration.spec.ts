import { spokenDuration } from '@shared-kernel/domain/spoken-duration';
import { describe, expect, it } from 'vitest';

describe('spokenDuration', () => {
  it('says whole hours in hours and the rest in minutes', () => {
    expect(spokenDuration(15 * 60_000)).toBe('15 minutes');
    expect(spokenDuration(60_000)).toBe('1 minute');
    expect(spokenDuration(60 * 60_000)).toBe('1 hour');
    expect(spokenDuration(24 * 60 * 60_000)).toBe('24 hours');
    expect(spokenDuration(90 * 60_000)).toBe('90 minutes');
  });
});
