import {
  notSearchableOf,
  searchableOf,
  severityOf,
} from '@replays/domain/services/station-searchability';
import { describe, expect, it } from 'vitest';

const READY = {
  searchesOn: true,
  judged: true,
  replayCheck: true,
  runsToReplay: 12,
  recentRuns: [],
  refusals: [],
  claimFlips: [],
  liveRunsAwaited: null,
} as const;

const OFF_LIVE = {
  kind: 'replay-off-live',
  shortfalls: ['success', 'discordance'],
  success: 0.21,
  discordance: 0.36,
  runs: 24,
  pairedTasks: 11,
  succeeded: 5,
  sentBackRuns: 0,
  sentBackSucceeded: 0,
  sentBackMeasure: 'replays',
  uncorrectedTasks: 12,
  sentBackTasks: 0,
  sidesRead: ['accepted'],
  missedClaims: [],
  referenceMisses: 0,
  maxSentBackSuccess: 0.3,
  minSideTasks: 5,
  minSuccess: 0.7,
  maxDiscordance: 0.2,
} as const;

describe('why a station cannot be searched (DOP-1)', () => {
  it('finds nothing on a station with a judge, a replay_check and replays that track live', () => {
    expect(notSearchableOf(READY)).toEqual([]);
  });

  it('names each missing piece, as Lab’s Heavy has none', () => {
    expect(
      notSearchableOf({
        ...READY,
        judged: false,
        replayCheck: false,
        refusals: [{ reason: 'replay-off-live', warning: OFF_LIVE }],
      }),
    ).toEqual([{ kind: 'no-judge' }, { kind: 'no-replay-check' }, OFF_LIVE]);
  });

  it('says so while people accepted none of the recent runs', () => {
    expect(
      notSearchableOf({
        ...READY,
        runsToReplay: 0,
        recentRuns: [{ unreplayableReason: null, reason: null }],
      }),
    ).toEqual([{ kind: 'no-runs-to-replay', recentRuns: 1, leftOut: [] }]);
  });

  it('gives only that searches are off when a person turned them off, whatever else the station lacks', () => {
    expect(
      notSearchableOf({
        ...READY,
        searchesOn: false,
        judged: false,
        runsToReplay: 0,
        recentRuns: [{ unreplayableReason: null, reason: null }],
      }),
    ).toEqual([{ kind: 'searches-off' }]);
  });

  it('gives no reason for the runs while no recent run reached the station, and reads it as not searchable', () => {
    const reasons = notSearchableOf({ ...READY, runsToReplay: 0 });

    expect(reasons).toEqual([]);
    expect(searchableOf(reasons, 0)).toBe(false);
  });

  it('reads a station with runs to replay and no blocking reason as searchable', () => {
    expect(searchableOf([{ kind: 'no-judge' }], 12)).toBe(true);
    expect(searchableOf([{ kind: 'no-replay-check' }], 12)).toBe(false);
  });

  it('warns of what needs a fix, and only informs of what clears as people accept work or what a person chose', () => {
    expect(severityOf({ kind: 'no-replay-check' })).toBe('warning');
    expect(
      severityOf({
        kind: 'no-runs-to-replay',
        recentRuns: 2,
        leftOut: [
          {
            unreplayableReason: 'task-gone',
            reason: 'Its task was deleted.',
            runs: 2,
          },
        ],
      }),
    ).toBe('warning');
    expect(
      severityOf({ kind: 'no-runs-to-replay', recentRuns: 2, leftOut: [] }),
    ).toBe('info');
    expect(severityOf({ kind: 'searches-off' })).toBe('info');
    expect(severityOf({ kind: 'no-judge' })).toBe('info');
  });

  it('names the recent runs left out of an empty set and why, as Pricey’s were (R10-2)', () => {
    const asked = 'It asked a person and went on with their answer.';

    expect(
      notSearchableOf({
        ...READY,
        runsToReplay: 0,
        recentRuns: [
          { unreplayableReason: 'asked-a-person', reason: asked },
          { unreplayableReason: null, reason: null },
          { unreplayableReason: 'task-gone', reason: 'Its task was deleted.' },
          { unreplayableReason: 'asked-a-person', reason: asked },
        ],
      }),
    ).toEqual([
      {
        kind: 'no-runs-to-replay',
        recentRuns: 4,
        leftOut: [
          { unreplayableReason: 'asked-a-person', reason: asked, runs: 2 },
          {
            unreplayableReason: 'task-gone',
            reason: 'Its task was deleted.',
            runs: 1,
          },
        ],
      },
    ]);
  });

  it('passes on too few calibrated tasks', () => {
    const uncalibrated = {
      kind: 'replay-uncalibrated',
      pairedTasks: 0,
      minTasks: 10,
      tasks: 6,
      uncorrectedTasks: 6,
      sentBackTasks: 0,
      minSideTasks: 5,
      measured: false,
    } as const;

    expect(
      notSearchableOf({
        ...READY,
        refusals: [{ reason: 'replay-uncalibrated', warning: uncalibrated }],
      }),
    ).toEqual([uncalibrated]);
  });

  it('passes on each gate the schedule skips for, the judge with its least stable claims (DOP-75)', () => {
    const unstable = {
      kind: 'judge-unstable',
      agreement: 23 / 30,
      compared: 30,
    } as const;
    const flaky = { kind: 'flaky-checks', flaky: 2, rechecked: 20 } as const;
    const flips = [{ claim: 'The note names the files.', flipped: 4 }];

    expect(
      notSearchableOf({
        ...READY,
        refusals: [
          { reason: 'judge-unstable', warning: unstable },
          { reason: 'flaky-checks', warning: flaky },
        ],
        claimFlips: flips,
      }),
    ).toEqual([{ ...unstable, claimFlips: flips }, flaky]);
  });

  it('blocks a search while a new live config has too few live runs to price its calibration, and says it clears by itself (R10-34)', () => {
    const reasons = notSearchableOf({
      ...READY,
      judged: false,
      liveRunsAwaited: { runs: 1, needed: 3 },
    });

    expect(reasons).toEqual([
      { kind: 'no-judge' },
      { kind: 'awaiting-live-runs', runs: 1, needed: 3 },
    ]);
    expect(searchableOf(reasons, 12)).toBe(false);
    expect(reasons.map(severityOf)).toEqual(['info', 'info']);
  });
});
