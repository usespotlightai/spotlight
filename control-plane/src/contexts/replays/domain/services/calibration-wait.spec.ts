import { calibrationWaitOf } from '@replays/domain/services/calibration-wait';
import type {
  QueuedRunStanding,
  StuckRun,
} from '@replays/domain/value-objects/calibration-wait';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-23T10:00:00.000Z');

const RUNNING = { isPaused: false };

const ITS_TURN: QueuedRunStanding = { itsTurn: true };

const stuck = (minutes: number, reason: StuckRun['reason']): StuckRun => ({
  itsTurn: false,
  reason,
  since: new Date(NOW.getTime() - minutes * 60_000),
  quiet: null,
  image: null,
  until: null,
  harness: null,
});

describe('what keeps a calibration from going on', () => {
  it('is nothing while no run is queued, or each only waits its turn', () => {
    expect(calibrationWaitOf(RUNNING, { judging: [], replay: [] })).toBeNull();
    expect(
      calibrationWaitOf(RUNNING, { judging: [ITS_TURN], replay: [ITS_TURN] }),
    ).toBeNull();
  });

  it('is the run stuck the longest, whichever work it does', () => {
    const judging = stuck(10, 'no-pool-matches');
    const replay = stuck(5, 'hosts-offline');

    expect(
      calibrationWaitOf(RUNNING, {
        judging: [ITS_TURN, judging],
        replay: [replay],
      }),
    ).toEqual({ work: 'judging', run: judging });
    expect(
      calibrationWaitOf(RUNNING, {
        judging: [stuck(1, 'usage-limit')],
        replay: [replay],
      }),
    ).toEqual({ work: 'replay', run: replay });
  });

  it('is its budget while it is paused at its ceiling, not a run', () => {
    expect(
      calibrationWaitOf(
        { isPaused: true },
        { judging: [stuck(10, 'no-pool-matches')], replay: [] },
      ),
    ).toBeNull();
  });
});
