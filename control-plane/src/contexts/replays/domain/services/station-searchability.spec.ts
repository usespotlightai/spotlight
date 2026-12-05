import { notSearchableOf } from '@replays/domain/services/station-searchability';
import { describe, expect, it } from 'vitest';

const READY = {
  searchesOn: true,
  judged: true,
  replayCheck: true,
  runsToReplay: 12,
  calibration: { kind: 'go', warning: null },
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
        calibration: { kind: 'refused', warning: OFF_LIVE },
      }),
    ).toEqual([{ kind: 'no-judge' }, { kind: 'no-replay-check' }, OFF_LIVE]);
  });

  it('says so while there are no accepted runs to replay, or searches are off', () => {
    expect(
      notSearchableOf({
        ...READY,
        searchesOn: false,
        runsToReplay: 0,
        calibration: null,
      }),
    ).toEqual([{ kind: 'searches-off' }, { kind: 'no-runs-to-replay' }]);
  });

  it('passes on too few calibrated tasks, but not a calibration still measuring', () => {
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
        calibration: { kind: 'refused', warning: uncalibrated },
      }),
    ).toEqual([uncalibrated]);
    expect(
      notSearchableOf({ ...READY, calibration: { kind: 'calibrating' } }),
    ).toEqual([]);
  });
});
