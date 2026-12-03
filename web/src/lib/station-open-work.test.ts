import { describe, expect, it } from 'vitest';

import type { LineMaintenance, Pattern } from '@/lib/maintenance';
import {
  capsOpenWork,
  notKnownHealthy,
  checkTitleOf,
  type OpenWork,
  openPatternsAt,
  openWorkAt,
  type RunningSearch,
  searchDetailOf,
  searchTitleOf,
  shownOpenWork,
  type StationRunningReplays,
} from '@/lib/station-open-work';
import { DELIVERY_ID } from '@/mocks/world';
import { lineMaintenanceOf, patternRecords } from '@/mocks/world/patterns';

const STATION = 'station_implementation';

const line = (states: readonly Pattern['state'][], stationIds = [STATION]) => {
  const [record] = Object.values(patternRecords());

  return {
    ...lineMaintenanceOf(DELIVERY_ID, []),
    patterns: states.map((state, at) => ({
      ...record.pattern,
      id: `pattern_${at}`,
      state,
      stationIds,
    })),
  } satisfies LineMaintenance;
};

const NOTHING: StationRunningReplays = { search: null, checks: [] };

const SEARCH: RunningSearch = {
  searchId: 'search_1',
  trigger: 'request',
  state: 'seeding',
  startedAt: '2026-12-03T00:15:00.000Z',
  requested: ['back-to-haiku-low'],
  spent: { amount: 3.44, currency: 'USD' },
  ceiling: { amount: 10, currency: 'USD' },
};

describe('openPatternsAt', () => {
  it('keeps the station’s patterns that wait for the team or are being fixed', () => {
    expect(
      openPatternsAt(
        line([
          'watching',
          'surfaced',
          'filed',
          'fixing',
          'resolved',
          'dismissed',
        ]),
        STATION,
      ).map((each) => each.state),
    ).toEqual(['surfaced', 'filed', 'fixing']);
  });

  it('leaves out patterns about other stations', () => {
    expect(
      openPatternsAt(line(['surfaced'], ['station_review']), STATION),
    ).toEqual([]);
  });
});

describe('notKnownHealthy', () => {
  it('is false only once both have loaded and nothing is open', () => {
    expect(notKnownHealthy(line([]), NOTHING, STATION)).toBe(false);
    expect(notKnownHealthy(undefined, NOTHING, STATION)).toBe(true);
    expect(notKnownHealthy(line([]), undefined, STATION)).toBe(true);
  });

  it('is true for an open pattern, a running search or a running check', () => {
    expect(notKnownHealthy(line(['surfaced']), NOTHING, STATION)).toBe(true);
    expect(
      notKnownHealthy(line([]), { ...NOTHING, search: SEARCH }, STATION),
    ).toBe(true);
    expect(
      notKnownHealthy(
        line([]),
        {
          ...NOTHING,
          checks: [
            {
              checkId: 'check_1',
              pullRequest: 42,
              commit: null,
              startedAt: SEARCH.startedAt,
            },
          ],
        },
        STATION,
      ),
    ).toBe(true);
  });
});

const CHECK = {
  checkId: 'check_1',
  pullRequest: 42,
  commit: null,
  startedAt: '2026-12-03T00:20:00.000Z',
};

const labelOf = (work: OpenWork): string =>
  work.kind === 'pattern' ? work.pattern.state : work.kind;

describe('openWorkAt', () => {
  it('puts what waits for the team first, then running replays, then what is filed or being fixed', () => {
    expect(
      openWorkAt(
        line(['fixing', 'surfaced', 'filed', 'surfaced']),
        { search: SEARCH, checks: [CHECK] },
        STATION,
      ).map(labelOf),
    ).toEqual(['surfaced', 'surfaced', 'search', 'check', 'filed', 'fixing']);
  });

  it('keeps the server’s order within a state', () => {
    expect(
      openWorkAt(
        line(['surfaced', 'fixing', 'surfaced']),
        NOTHING,
        STATION,
      ).map((work) => (work.kind === 'pattern' ? work.pattern.id : work.kind)),
    ).toEqual(['pattern_0', 'pattern_2', 'pattern_1']);
  });

  it('is empty before anything loads', () => {
    expect(openWorkAt(undefined, undefined, STATION)).toEqual([]);
  });
});

describe('shownOpenWork', () => {
  const work = (count: number) =>
    openWorkAt(line(Array(count).fill('surfaced')), NOTHING, STATION);

  it('shows 5 of 7 or more until a person asks for all', () => {
    expect(capsOpenWork(work(7))).toBe(true);
    expect(shownOpenWork(work(7), false)).toHaveLength(5);
    expect(shownOpenWork(work(7), true)).toHaveLength(7);
  });

  it('shows all of 6 or fewer, so it never hides a single row', () => {
    expect(capsOpenWork(work(6))).toBe(false);
    expect(shownOpenWork(work(6), false)).toHaveLength(6);
  });
});

describe('a running search', () => {
  it('names the change a person asked to test, and what it spent so far', () => {
    expect(searchTitleOf(SEARCH)).toBe('Testing back-to-haiku-low');
    expect(searchDetailOf(SEARCH)).toMatch(
      /^Started .+, replaying the live config, \$3\.44 of \$10\.00 spent$/,
    );
  });

  it('says a scheduled search looks for a better config', () => {
    expect(
      searchTitleOf({ ...SEARCH, trigger: 'schedule', requested: [] }),
    ).toBe('Searching for a better config');
  });
});

describe('a running replay check', () => {
  it('names its pull request, or else its commit', () => {
    const check = {
      checkId: 'check_1',
      pullRequest: 42,
      commit: null,
      startedAt: SEARCH.startedAt,
    };

    expect(checkTitleOf(check)).toBe('Replay check of pull request #42');
    expect(
      checkTitleOf({ ...check, pullRequest: null, commit: 'abcdef1234' }),
    ).toBe('Replay check of commit abcdef1');
  });
});
