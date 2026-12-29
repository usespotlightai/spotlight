import { timeZoneInput } from '@work/presentation/http/mappers/time-zone-input';
import { describe, expect, it } from 'vitest';

describe('timeZoneInput', () => {
  it('takes a time zone, and leaves out what is none', () => {
    expect(timeZoneInput('Europe/Berlin')).toBe('Europe/Berlin');
    expect(timeZoneInput('Mars/Olympus')).toBeNull();
    expect(timeZoneInput('')).toBeNull();
    expect(timeZoneInput(7)).toBeNull();
  });
});
