import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type {
  CalibrationWait,
  CalibrationWork,
  QueuedRunStanding,
} from '@replays/domain/value-objects/calibration-wait';
import { firstOf } from '@shared-kernel/domain/item-at';

const stuckAt = (
  work: CalibrationWork,
  queued: readonly QueuedRunStanding[],
): readonly CalibrationWait[] =>
  queued.flatMap((run) => (run.itsTurn ? [] : [{ work, run }]));

/**
 * What keeps a calibration from going on: the queued run that has been stuck the longest. Null while its queued runs
 * only wait their turn, and while it is paused at its ceiling, where it waits for its budget.
 */
export const calibrationWaitOf = (
  calibration: Pick<Replay, 'isPaused'>,
  queued: Readonly<Record<CalibrationWork, readonly QueuedRunStanding[]>>,
): CalibrationWait | null =>
  calibration.isPaused
    ? null
    : (firstOf(
        [
          ...stuckAt('judging', queued.judging),
          ...stuckAt('replay', queued.replay),
        ].sort(
          (one, other) => one.run.since.getTime() - other.run.since.getTime(),
        ),
      ) ?? null);
