import { describe, expect, it } from 'vitest';

import type { LineMaintenance, Pattern } from '@/lib/maintenance';
import {
  calibrationDetailOf,
  calibrationTitleOf,
  calibrationWaitOf,
  capsOpenWork,
  endedCalibrationDetailOf,
  endedCalibrationTitleOf,
  checkPlanOf,
  notKnownHealthy,
  checkTitleOf,
  type OpenWork,
  openPatternsAt,
  openWorkAt,
  type RunningCalibration,
  type RunningCheck,
  type RunningSearch,
  searchDetailOf,
  searchPatternOf,
  searchLadderOf,
  searchPlanOf,
  searchProgressOf,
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

const NOTHING: StationRunningReplays = {
  search: null,
  calibration: null,
  lastCalibration: null,
  checks: [],
};

const SEARCH: RunningSearch = {
  searchId: 'search_1',
  trigger: 'request',
  state: 'seeding',
  calibrating: false,
  startedAt: '2026-12-03T00:15:00.000Z',
  requested: ['back-to-haiku-low'],
  askedFor: [],
  spent: { amount: 3.44, currency: 'USD' },
  ceiling: { amount: 10, currency: 'USD' },
  plan: {
    patternTasks: 0,
    otherTasks: 10,
    heldOutTasks: 3,
    repeats: 1,
    seedRepeats: 3,
    candidates: 1,
    runs: 42,
    expected: { amount: 2.1, currency: 'USD' },
    judging: null,
  },
  pattern: null,
  ladder: [],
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
              plan: null,
            },
          ],
        },
        STATION,
      ),
    ).toBe(true);
  });
});

const CHECK: RunningCheck = {
  checkId: 'check_1',
  pullRequest: 42,
  commit: null,
  startedAt: '2026-12-03T00:20:00.000Z',
  plan: null,
};

const CALIBRATION: RunningCalibration = {
  replayId: 'replay_calibration',
  startedAt: '2026-12-03T00:15:00.000Z',
  spent: { amount: 4.53, currency: 'USD' },
  ceiling: { amount: 6, currency: 'USD' },
  pausedAt: null,
  waiting: null,
};

const WAITING: NonNullable<RunningCalibration['waiting']> = {
  work: 'judging',
  reason: 'no-pool-matches',
  since: '2026-12-03T00:20:00.000Z',
  quiet: null,
  image: null,
  until: null,
  harness: null,
};

describe('a running calibration', () => {
  it('says the station is calibrating and what it spent so far (R10-10)', () => {
    expect(calibrationDetailOf(CALIBRATION)).toMatch(
      /^Started .+, \$4\.53 of \$6\.00 spent$/,
    );
    expect(calibrationTitleOf(CALIBRATION)).toBe('Calibrating the station');
  });

  it('says a calibration paused at its ceiling is paused, keeping what it spent', () => {
    expect(
      calibrationTitleOf({
        ...CALIBRATION,
        pausedAt: '2026-12-03T00:30:00.000Z',
      }),
    ).toBe('Calibration paused at the spending limit');
  });

  it('says why its queued judging cannot start, and since when', () => {
    expect(calibrationWaitOf({ ...CALIBRATION, waiting: WAITING })).toMatch(
      /^Waiting since .+\. Connect a compatible pool or host to start this judging run\./,
    );
  });

  it('names the replay runs when those cannot start', () => {
    expect(
      calibrationWaitOf({
        ...CALIBRATION,
        waiting: {
          ...WAITING,
          work: 'replay',
          reason: 'image-unavailable',
          image: 'spotlight-runner:local',
        },
      }),
    ).toMatch(
      /No online host can start image spotlight-runner:local for this replay run\./,
    );
  });

  it('names the offline hosts its judging waits for', () => {
    expect(
      calibrationWaitOf({
        ...CALIBRATION,
        waiting: {
          ...WAITING,
          reason: 'hosts-offline',
          quiet: { hosts: ['dev-host'], since: null },
        },
      }),
    ).toBe(
      'Queued. dev-host is the only compatible host for this judging run and is offline.',
    );
  });

  it('says that no online host has a default image ready for its judging', () => {
    expect(
      calibrationWaitOf({
        ...CALIBRATION,
        waiting: { ...WAITING, reason: 'no-default-image' },
      }),
    ).toMatch(/^Waiting since .+\. Waiting for an online host’s default image/);
  });

  it('names the agent that no online host has for its judging or its replays', () => {
    const lacking = {
      ...WAITING,
      reason: 'harness-unavailable',
      harness: 'codex',
    } as const;
    const agents = [{ id: 'codex', name: 'Codex' }];

    expect(
      calibrationWaitOf({ ...CALIBRATION, waiting: lacking }, agents),
    ).toMatch(
      /^Waiting since .+\. No online host has Codex in the image for this judging run\. Add it to the image or start a compatible host\.$/,
    );
    expect(
      calibrationWaitOf(
        { ...CALIBRATION, waiting: { ...lacking, work: 'replay' } },
        agents,
      ),
    ).toMatch(
      /in the image for this replay run\. Add it to the image or start a compatible host\.$/,
    );
  });

  it('says that a usage limit or a rejected credential pauses its judging', () => {
    expect(
      calibrationWaitOf({
        ...CALIBRATION,
        waiting: { ...WAITING, reason: 'rejected-credential' },
      }),
    ).toBe(
      'Paused: the model provider rejected the runner’s credential. Judging runs won’t start until it resumes.',
    );
    expect(
      calibrationWaitOf({
        ...CALIBRATION,
        waiting: {
          ...WAITING,
          reason: 'usage-limit',
          until: '2026-12-03T05:00:00.000Z',
        },
      }),
    ).toMatch(/^Paused until /);
  });

  it('says nothing while its work goes on', () => {
    expect(calibrationWaitOf(CALIBRATION)).toBeNull();
  });
});

const labelOf = (work: OpenWork): string =>
  work.kind === 'pattern' ? work.pattern.state : work.kind;

describe('openWorkAt', () => {
  it('puts what waits for the team first, then running replays, then what is filed or being fixed', () => {
    expect(
      openWorkAt(
        line(['fixing', 'surfaced', 'filed', 'surfaced']),
        {
          search: SEARCH,
          calibration: CALIBRATION,
          lastCalibration: null,
          checks: [CHECK],
        },
        STATION,
      ).map(labelOf),
    ).toEqual([
      'surfaced',
      'surfaced',
      'search',
      'calibration',
      'check',
      'filed',
      'fixing',
    ]);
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

  it('says it is calibrating the station while its first step runs, and what it spent (R10-10)', () => {
    const calibrating = { ...SEARCH, calibrating: true };

    expect(searchDetailOf(calibrating)).toMatch(
      /^Started .+, calibrating the station, \$3\.44 of \$10\.00 spent$/,
    );
    expect(searchProgressOf(calibrating)).toBe(
      'Calibrating the station, $3.44 of $10.00 spent',
    );
  });

  it('names a pattern it was asked to fix by the pattern’s summary, not its ask (R10-6)', () => {
    expect(
      searchTitleOf({
        ...SEARCH,
        requested: [],
        askedFor: ['Runs of Pricey cost more than they used to'],
      }),
    ).toBe('Searching for a fix: Runs of Pricey cost more than they used to');
    expect(
      searchTitleOf({
        ...SEARCH,
        askedFor: ['Runs of Pricey cost more than they used to'],
      }),
    ).toBe(
      'Searching for a fix: Runs of Pricey cost more than they used to, and testing back-to-haiku-low',
    );
  });

  it('says which cheaper models a cost search tried, in one sentence (R11-P2-75)', () => {
    expect(searchLadderOf(SEARCH)).toBeNull();
    expect(
      searchLadderOf({
        ...SEARCH,
        ladder: [
          { model: 'claude-haiku-5-5', state: 'failed' },
          { model: 'claude-sonnet-5-5', state: 'passed' },
        ],
      }),
    ).toBe(
      "Trying cheaper models, cheapest first: claude-haiku-5-5 didn't pass, claude-sonnet-5-5 passed.",
    );
  });

  it('says what it plans to replay and what that is expected to cost (R7-5)', () => {
    expect(searchPlanOf(SEARCH)).toBe(
      '10 tasks, 1 repeat, up to 1 candidate. Estimated cost for 42 runs: $2.10. Judging cost unknown.',
    );
    expect(
      searchPlanOf({
        ...SEARCH,
        plan: {
          ...SEARCH.plan,
          patternTasks: 4,
          otherTasks: 10,
          repeats: 2,
          candidates: 4,
        },
      }),
    ).toBe(
      '4 pattern tasks and 10 others, 2 repeats, up to 4 candidates. Estimated cost for 42 runs: $2.10. Judging cost unknown.',
    );
  });

  it('says what judging the planned runs adds (R10-13)', () => {
    expect(
      searchPlanOf({
        ...SEARCH,
        plan: { ...SEARCH.plan, judging: { amount: 9.66, currency: 'USD' } },
      }),
    ).toBe(
      '10 tasks, 1 repeat, up to 1 candidate. Estimated cost for 42 runs: $2.10 plus $9.66 for judging',
    );
    expect(searchPlanOf(SEARCH)).toBe(
      '10 tasks, 1 repeat, up to 1 candidate. Estimated cost for 42 runs: $2.10. Judging cost unknown.',
    );
  });

  it('says whether the live config shows the pattern it aims at, before any candidate runs (R7-5)', () => {
    const aimed = (pattern: RunningSearch['pattern']): RunningSearch => ({
      ...SEARCH,
      pattern,
    });

    expect(searchPatternOf(SEARCH)).toBeNull();
    expect(
      searchPatternOf(
        aimed({ proof: 'replay', reproduction: null, failureKind: null }),
      ),
    ).toBe(
      'Checking whether the live configuration reproduces the pattern on affected tasks.',
    );
    expect(
      searchPatternOf(
        aimed({
          proof: 'replay',
          reproduction: {
            tasks: 4,
            shown: 6,
            scored: 8,
            otherShown: 1,
            otherScored: 20,
          },
          failureKind: 'task-bound',
        }),
      ),
    ).toBe(
      'With the live configuration, the pattern appeared in 6 of 8 replays of affected tasks and 1 of 20 other replays.',
    );
    expect(
      searchPatternOf(
        aimed({ proof: 'canary', reproduction: null, failureKind: null }),
      ),
    ).toBe(
      'Replays can’t reproduce this pattern. One change will go to a canary test.',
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
    const check: RunningCheck = { ...CHECK, startedAt: SEARCH.startedAt };

    expect(checkTitleOf(check)).toBe('Replay check of pull request #42');
    expect(
      checkTitleOf({ ...check, pullRequest: null, commit: 'abcdef1234' }),
    ).toBe('Replay check of commit abcdef1');
  });

  it('says what it replays and the most it may spend, its baseline included (R7-5)', () => {
    expect(checkPlanOf(CHECK)).toBeNull();
    expect(
      checkPlanOf({
        ...CHECK,
        plan: {
          tasks: 14,
          patternTasks: 0,
          repeats: 1,
          baselineRepeats: 3,
          ceiling: { amount: 10, currency: 'USD' },
        },
      }),
    ).toBe('Plan: 14 tasks, 1 repeat, live config 3 times, up to $10.00');
    expect(
      checkPlanOf({
        ...CHECK,
        plan: {
          tasks: 14,
          patternTasks: 4,
          repeats: 1,
          baselineRepeats: 3,
          ceiling: { amount: 10, currency: 'USD' },
        },
      }),
    ).toBe(
      'Plan: 4 pattern tasks and 10 others, 1 repeat, live config 3 times, up to $10.00',
    );
    expect(
      checkPlanOf({
        ...CHECK,
        plan: {
          tasks: 1,
          patternTasks: 0,
          repeats: 2,
          baselineRepeats: null,
          ceiling: { amount: 10, currency: 'USD' },
        },
      }),
    ).toBe('Plan: 1 task, 2 repeats, up to $10.00');
  });
});

describe('an ended calibration', () => {
  it('says when it ended and what it spent in all, judging included (F10)', () => {
    expect(
      endedCalibrationDetailOf({
        replayId: 'replay_calibration',
        endedAt: '2026-12-03T00:45:00.000Z',
        spent: { amount: 9.16, currency: 'USD' },
        ceiling: { amount: 21, currency: 'USD' },
        outcome: 'read',
        rates: null,
      }),
    ).toMatch(/^Ended .+, \$9\.16 of \$21\.00 spent$/);
  });

  it('says the team’s judge changed when that stopped it', () => {
    expect(
      endedCalibrationTitleOf({
        replayId: 'replay_calibration',
        endedAt: '2026-12-03T00:45:00.000Z',
        spent: { amount: 9.16, currency: 'USD' },
        ceiling: { amount: 21, currency: 'USD' },
        outcome: 'judge-changed',
        rates: null,
      }),
    ).toBe('Calibration stopped because the team’s judge changed');
  });
});
