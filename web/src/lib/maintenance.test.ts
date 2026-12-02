import { describe, expect, it } from 'vitest';

import { patternOf, viewOf } from '@/lib/insights';
import {
  causeOf,
  configFixUnappliedOf,
  patternIdOfLink,
  patternPath,
  stateOf,
} from '@/lib/maintenance';
import {
  FIXING_PATTERN_ID,
  UNAPPLIED_FIX_PATTERN_ID,
  patternRecords,
} from '@/mocks/world/patterns';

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

describe('a fix that changed the station config', () => {
  const fixing = () => patternRecords()[FIXING_PATTERN_ID].pattern;

  it('does not read as fixed while the runs have not taken the new config', () => {
    expect(
      stateOf({
        ...fixing(),
        configFix: {
          mergedAt: '2026-11-28T10:00:00.000Z',
          unappliedAt: null,
        },
      }),
    ).toBe('Fixed in the station config, waiting for runs on the new config');
    expect(stateOf(fixing())).toBe('Fixed, watching for new corrections');
  });

  it('says why a waiting pattern came back once the runs did not take the new config', () => {
    const unapplied = patternRecords()[UNAPPLIED_FIX_PATTERN_ID].pattern;

    expect(configFixUnappliedOf(unapplied)).toContain(
      'but the runs of the station still use the config from before it',
    );
    expect(configFixUnappliedOf(unapplied)).toContain(
      'Apply it and dismiss the pattern, or file the pattern again.',
    );
    expect(configFixUnappliedOf(fixing())).toBeNull();
  });

  it('puts the cause in the station config, as its state does, whatever type the pattern was found as', () => {
    const inCode = { ...fixing(), type: 'codebase' as const };

    expect(causeOf(inCode)).toBe('In the code');
    expect(
      causeOf({
        ...inCode,
        configFix: {
          mergedAt: '2026-11-28T10:00:00.000Z',
          unappliedAt: null,
        },
      }),
    ).toBe('In the station config');
    expect(causeOf(patternRecords()[UNAPPLIED_FIX_PATTERN_ID].pattern)).toBe(
      'In the station config',
    );
  });
});
