import { describe, expect, it } from 'vitest';

import { patternOf, viewOf } from '@/lib/insights';
import { patternIdOfLink, patternPath, rateChangeOf } from '@/lib/maintenance';

describe('pattern links', () => {
  it('opens a pattern beside the Patterns tab', () => {
    expect(patternPath('acme', 'team_1', 'pattern_1')).toBe(
      '/w/acme/team/team_1/insights?tab=patterns&pattern=pattern_1',
    );
  });

  it('reads the selected pattern on the Patterns tab only', () => {
    expect(
      patternOf(viewOf(new URLSearchParams('tab=patterns&pattern=pattern_1'))),
    ).toBe('pattern_1');
    expect(
      patternOf(viewOf(new URLSearchParams('tab=cost&pattern=pattern_1'))),
    ).toBeNull();
    expect(
      patternOf(viewOf(new URLSearchParams('tab=patterns&pattern='))),
    ).toBeNull();
  });

  it('finds the pattern a notice links to', () => {
    expect(patternIdOfLink('insights?tab=patterns&pattern=pattern_1')).toBe(
      'pattern_1',
    );
    expect(patternIdOfLink('/insights?tab=patterns&pattern=pattern_1')).toBe(
      'pattern_1',
    );
    expect(patternIdOfLink('insights?tab=cost&pattern=pattern_1')).toBeNull();
    expect(patternIdOfLink('lines/line_1/stations/station_1')).toBeNull();
  });
});

describe('the corrections per run against the 30 days before', () => {
  it('reads as one phrase where nothing ran before', () => {
    expect(
      rateChangeOf({ before: null, after: 0.02, verdict: 'insufficient' }),
    ).toEqual({ value: '0.02', detail: 'No runs before to compare with' });
  });

  it('names the rate before beside a verdict', () => {
    expect(
      rateChangeOf({ before: 0.05, after: 0.02, verdict: 'insufficient' })
        .detail,
    ).toBe('Too few runs to compare with the 0.05 before');
    expect(
      rateChangeOf({ before: 0.31, after: 0.18, verdict: 'better' }).detail,
    ).toBe('Fewer corrections than the 0.31 before');
    expect(
      rateChangeOf({ before: 0.31, after: 0.3, verdict: 'unchanged' }).detail,
    ).toBe('No clear difference from the 0.31 before');
  });

  it('says no runs where none ran since', () => {
    expect(
      rateChangeOf({ before: null, after: null, verdict: 'insufficient' })
        .value,
    ).toBe('No runs');
  });
});
