import { describe, expect, it } from 'vitest';

import { patternOf, viewOf } from '@/lib/insights';
import { patternIdOfLink, patternPath } from '@/lib/maintenance';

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
