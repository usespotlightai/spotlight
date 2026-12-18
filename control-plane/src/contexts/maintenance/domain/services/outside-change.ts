import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { DAY_MS } from '@maintenance/domain/value-objects/usage-detector';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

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

interface AimedPattern {
  readonly id: PatternId;
  readonly searchFix: { readonly pullRequest: PullRequestUrl } | null;
  readonly link: { readonly to: PatternId } | null;
  readonly searchedWith: PatternId | null;
}

// The patterns a station config change of Spotlight's own search aims at: the patterns that asked the search, the patterns that claim its pull request as their fix, and the patterns these are linked to or went to the search of. Only these take it as an outside change; the other patterns of the station keep their own searches (R11-P1-102).
// Null when no pattern does, as for a person's change or a search no pattern asked: such a change may reach any pattern of the station.
export const outsideChangeAimOf = (
  askedBy: readonly PatternId[],
  pullRequest: PullRequestUrl | null,
  patterns: readonly AimedPattern[],
): readonly PatternId[] | null => {
  const claimedBy = patterns.filter(
    (each) =>
      pullRequest !== null &&
      each.searchFix?.pullRequest.equals(pullRequest) === true,
  );
  const aim = [...askedBy, ...claimedBy.map((each) => each.id)];

  if (aim.length === 0) {
    return null;
  }

  const aimed = patterns.filter((each) => aim.some((id) => id.equals(each.id)));
  const leads = aimed.flatMap((each) =>
    [each.link?.to, each.searchedWith].filter(
      (id): id is PatternId => id !== null && id !== undefined,
    ),
  );

  return [...aim, ...leads].filter(
    (id, at, all) => all.findIndex((other) => other.equals(id)) === at,
  );
};
