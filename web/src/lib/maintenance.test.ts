import { describe, expect, it } from 'vitest';

import { patternOf, viewOf } from '@/lib/insights';
import {
  causeOf,
  changeBlockOf,
  changeVerdictOf,
  configFixUnappliedOf,
  historyCheckOf,
  patternIdOfLink,
  patternPath,
  rateChangeOf,
  refusalOf,
  searchProposalOf,
  stateOf,
  withoutRunOf,
} from '@/lib/maintenance';
import {
  FIXING_PATTERN_ID,
  UNAPPLIED_FIX_PATTERN_ID,
  UNEXERCISED_REMOVAL_PATTERN_ID,
  WATCHED_REMOVAL_PATTERN_ID,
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
  const bySearch = {
    kind: 'search',
    taskId: null,
    proposalId: null,
    revisionId: null,
    retirementId: null,
    pullRequest: null,
  } as const;

  it('does not read as fixed while the runs have not taken the new config', () => {
    expect(
      stateOf({
        ...fixing(),
        configFix: {
          mergedAt: '2026-11-28T10:00:00.000Z',
          files: ['skills/core/tidepool-conventions/SKILL.md'],
          unappliedAt: null,
          unappliedParts: null,
        },
      }),
    ).toBe('Fix merged. Waiting for runs with the updated configuration');
    expect(stateOf(fixing())).toBe('Fixed, watching for new corrections');
  });

  it('does not read as fixed while a station search has it', () => {
    expect(stateOf({ ...fixing(), route: bySearch, fixingSince: null })).toBe(
      'Sent to a station search',
    );
  });

  it('reads as fixed once the runs use the config that its station search changed', () => {
    expect(stateOf({ ...fixing(), route: bySearch })).toBe(
      'Fixed, watching for new corrections',
    );
  });

  it('says why the fix of its station search has no config pull request yet (R11-P1-104)', () => {
    const reason =
      'A proven fix waits for config pull request #1085 to merge or close.';

    expect(
      stateOf({
        ...fixing(),
        route: bySearch,
        fixingSince: null,
        searchBlock: { at: '2026-12-18T10:00:00.000Z', reason },
      }),
    ).toBe(reason);
  });

  it('names the outside change it watches instead of a station search (R11-P2-82)', () => {
    const says = 'Watching runs since search 8a64e4bb’s change in #970.';

    expect(
      stateOf({
        ...fixing(),
        route: bySearch,
        outsideChange: {
          pullRequest: 'https://github.com/acme/config/pull/970',
          number: 970,
          searchId: '8a64e4bb-91fd-41fc-be6f-4d4363552c2e',
          liveSince: '2026-11-28T10:00:00.000Z',
          says,
        },
      }),
    ).toBe(says);
  });

  it('names the config pull request a station search opened, until the team merges it (R10-28)', () => {
    const proposed = {
      ...fixing(),
      route: bySearch,
      fixingSince: null,
      searchPullRequest: {
        pullRequest: 'https://github.com/acme/config/pull/573',
        number: 573,
      },
    } as const;

    expect(stateOf(proposed)).toBe(
      'Waiting for the team to merge the configuration change in #573',
    );
    expect(
      searchProposalOf({ ...proposed, searchPullRequest: null }),
    ).toBeNull();
  });

  it('says why a waiting pattern came back once the runs did not take the new config', () => {
    const unapplied = patternRecords()[UNAPPLIED_FIX_PATTERN_ID].pattern;

    expect(configFixUnappliedOf(unapplied)).toContain(
      'but this station still uses the tidepool-conventions skill from before it.',
    );
    expect(configFixUnappliedOf(unapplied)).toContain(
      'Apply the line’s Terraform configuration to activate the changes, then dismiss the pattern. You can also file the pattern again.',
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
          files: ['skills/core/tidepool-conventions/SKILL.md'],
          unappliedAt: null,
          unappliedParts: null,
        },
      }),
    ).toBe('In the station config');
    expect(causeOf(patternRecords()[UNAPPLIED_FIX_PATTERN_ID].pattern)).toBe(
      'In the station config',
    );
  });

  it('names every part of the config the runs still use from before the fix', () => {
    const unapplied = patternRecords()[UNAPPLIED_FIX_PATTERN_ID].pattern;
    const fix = unapplied.configFix;

    if (fix === null) {
      throw new Error('the mock has a config fix');
    }

    expect(
      configFixUnappliedOf({
        ...unapplied,
        configFix: {
          ...fix,
          unappliedParts: [
            { kind: 'prompt', key: null },
            { kind: 'settings', key: null },
            { kind: 'skill', key: 'tidepool-conventions' },
          ],
        },
      }),
    ).toContain(
      'still uses the station’s prompt, the station’s Terraform settings and the tidepool-conventions skill from before it.',
    );
    expect(
      configFixUnappliedOf({
        ...unapplied,
        configFix: { ...fix, files: null, unappliedParts: null },
      }),
    ).toContain('still uses the config from before it.');
  });
});

describe('the verdict on the merged change of a pattern’s search (DOP-51)', () => {
  const recorded = (id: string) => patternRecords()[id].pattern;

  it('says what it waits for while the verdict is due', () => {
    expect(changeVerdictOf(recorded(WATCHED_REMOVAL_PATTERN_ID))).toMatch(
      /^Spotlight cannot count this pattern on each run, .* to catch harm\. Due by .+\.$/,
    );
  });

  it('keeps saying what an ended watch found, even one no run tried', () => {
    expect(changeVerdictOf(recorded(UNEXERCISED_REMOVAL_PATTERN_ID))).toMatch(
      /^Not exercised: no run at the station in the 28 days after the change, so the harm watch checked nothing\. Ended .+\.$/,
    );
  });

  it('says nothing for a pattern whose search changed nothing', () => {
    expect(changeVerdictOf(recorded(FIXING_PATTERN_ID))).toBeNull();
  });
});

describe('the history check of a pattern', () => {
  const checked = (
    historyCheck: Partial<{
      caught: number;
      missed: number;
      tooWide: number;
      notCheckable: number;
    }>,
  ) => {
    const { pattern } = patternRecords()[FIXING_PATTERN_ID];

    if (pattern.source !== 'corrections' || pattern.historyCheck === null) {
      throw new Error('the fixing pattern has a history check');
    }

    return historyCheckOf({
      ...pattern,
      historyCheck: {
        ...pattern.historyCheck,
        caught: 0,
        missed: 0,
        tooWide: 0,
        notCheckable: 0,
        ...historyCheck,
      },
    });
  };

  it('says a check that could check no correction shows nothing about the fix', () => {
    expect(checked({ notCheckable: 1 })).toBe(
      'None of the corrections could be checked (1 unavailable). The fix is unverified.',
    );
    expect(checked({})).toBe(
      'No corrections could be checked, so the fix is unverified.',
    );
  });

  it('counts the corrections it could not check beside the ones it did', () => {
    expect(checked({ caught: 3, notCheckable: 1 })).toBe(
      '3 caught, 0 missed, 0 too wide, 1 unavailable for review',
    );
    expect(checked({ caught: 2, missed: 1 })).toBe(
      '2 caught, 1 missed, 0 too wide',
    );
  });
});

describe('corrections no run could take (R11-P3-3)', () => {
  it('says how many the rate leaves out, and nothing when none', () => {
    expect(withoutRunOf({ withoutRun: 2 })).toBe(
      'Excluded 2 with no linked run',
    );
    expect(withoutRunOf({ withoutRun: 0 })).toBeNull();
  });
});

describe('the corrections per run against the 30 days before', () => {
  it('reads as one phrase where nothing ran before', () => {
    expect(rateChangeOf({ before: null, after: 0.02 })).toEqual({
      value: '0.02',
      detail: 'No earlier runs to compare',
    });
  });

  it('names the rate before and gives no verdict', () => {
    expect(rateChangeOf({ before: 0.31, after: 0.18 }).detail).toBe(
      '0.31 per run before',
    );
  });

  it('says no runs where none ran since', () => {
    expect(rateChangeOf({ before: null, after: null }).value).toBe('No runs');
  });
});

describe('refusalOf (R7-5)', () => {
  it('keeps the first sentence of why a search was refused (R10-8)', () => {
    expect(
      refusalOf(
        'The station search cannot start: Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station. The judge passes work people sent back. Please start a calibration again.',
      ),
    ).toBe(
      'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station.',
    );
  });

  it('keeps amounts whole', () => {
    expect(
      refusalOf(
        "The pattern cannot be filed: The line's canaries reached their monthly canary ceiling: 20.49 USD committed of 30.00 USD. Next month starts: 2027-02-01.",
      ),
    ).toBe(
      "The line's canaries reached their monthly canary ceiling: 20.49 USD committed of 30.00 USD.",
    );
  });

  it('keeps a message that is one sentence already', () => {
    expect(refusalOf('Not found')).toBe('Not found');
  });
});

describe('why a person may not change what the team learned', () => {
  it.each([
    ['dismiss', 'dismiss its patterns'],
    ['unlink', 'unlink its patterns'],
    ['retract', 'retract or restore its corrections'],
  ] as const)('says who can %s when they may not', (change, what) => {
    expect(changeBlockOf({ mayChange: false }, change)).toBe(
      `Only members of the team and workspace admins can ${what}.`,
    );
  });

  it('is nothing when they may, or when an older server does not say', () => {
    expect(changeBlockOf({ mayChange: true }, 'dismiss')).toBeNull();
    expect(changeBlockOf({}, 'dismiss')).toBeNull();
  });
});
