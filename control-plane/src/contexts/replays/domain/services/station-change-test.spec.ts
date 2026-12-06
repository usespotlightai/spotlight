import {
  stationChangeTestModeOf,
  testsPatternIn,
} from '@replays/domain/services/station-change-test';
import { describe, expect, it } from 'vitest';

describe('the modes of a station change test', () => {
  it('tests in test mode unless a search is asked for', () => {
    expect(stationChangeTestModeOf(null)).toBe('test');
    expect(stationChangeTestModeOf('search')).toBe('search');
    expect(stationChangeTestModeOf('other')).toBeNull();
  });

  it('tests a fix for a pattern in test mode only (R7-5)', () => {
    expect(testsPatternIn('test')).toBe(true);
    expect(testsPatternIn('search')).toBe(false);
  });
});
