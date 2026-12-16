import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';

/** How long after an outside change went live a pattern's own search waits for the runs on it to measure the pattern (R11-P2-82). */
export const OUTSIDE_CHANGE_DEFERS_FOR_MS = 7 * DAY_MS;

/** A change Spotlight sees late still gets a day to measure the runs it already has. */
const OUTSIDE_CHANGE_MEASURED_FOR_AT_LEAST_MS = DAY_MS;

/** Until when a pattern's own search waits on an outside change: a week from when it went live, and at least a day from when Spotlight saw it. */
export const outsideChangeDefersUntil = (liveSince: Date, seenAt: Date): Date =>
  new Date(
    Math.max(
      liveSince.getTime() + OUTSIDE_CHANGE_DEFERS_FOR_MS,
      seenAt.getTime() + OUTSIDE_CHANGE_MEASURED_FOR_AT_LEAST_MS,
    ),
  );

interface RunOnConfig {
  readonly beganAt: Date;
  // The config the run's agent read: without the judge.
  readonly agentFingerprint: string | null;
}

/** When the station took a run config no pull request dates: the first of the newest runs on it that no run on another run config followed. Null when the newest run is on another. */
export const firstRunOn = (
  newestFirst: readonly RunOnConfig[],
  runFingerprint: string,
): Date | null => {
  let first: Date | null = null;

  for (const run of newestFirst) {
    if (run.agentFingerprint !== runFingerprint) {
      break;
    }

    first = run.beganAt;
  }

  return first;
};
