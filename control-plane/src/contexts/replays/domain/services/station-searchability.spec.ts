import { notSearchableOf } from '@replays/domain/services/station-searchability';
import { describe, expect, it } from 'vitest';

const READY = {
  searchesOn: true,
  judged: true,
  replayCheck: true,
  runsToReplay: 12,
  recentRuns: [],
  refusals: [],
  claimFlips: [],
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

  it('says so while there are no accepted runs to replay, or searches are off', () => {
    expect(
      notSearchableOf({
        ...READY,
        searchesOn: false,
        runsToReplay: 0,
      }),
    ).toEqual([
      { kind: 'searches-off' },
      { kind: 'no-runs-to-replay', recentRuns: 0, leftOut: [] },
    ]);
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
});
