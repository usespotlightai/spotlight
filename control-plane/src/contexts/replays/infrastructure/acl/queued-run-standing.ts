import type { QueuedRunStanding } from '@replays/domain/value-objects/calibration-wait';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';

// Runs decides which waits only take their turn; Replays keeps the reason of the others alone.
export const queuedRunStandingOf = (wait: QueuedWaitFact): QueuedRunStanding =>
  wait.itsTurn
    ? { itsTurn: true }
    : {
        itsTurn: false,
        reason: wait.reason,
        since: wait.since,
        quiet: wait.quiet,
        image: wait.image,
        until: wait.until,
        harness: wait.harness,
      };
