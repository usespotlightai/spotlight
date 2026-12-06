import type { SearchedPattern } from '@replays/application/ports/station-search-requests.port';

export const PATTERN_AIMS = Symbol('REPLAYS_PATTERN_AIMS');

/**
 * The pattern a person's own fix is for, so its replays aim at the pattern's
 * tasks and per-run signal as an agent's candidate does (maintenance owns
 * patterns and provides this port). Null when there is no such pattern, or a
 * replay cannot show it.
 */
export interface PatternAimsPort {
  // A pattern of the team, by its id.
  ofPattern(input: {
    readonly workspaceId: string;
    readonly teamId: string;
    readonly patternId: string;
  }): Promise<SearchedPattern | null>;

  // The one pattern whose maintenance task opened the pull request of this number, at this station.
  ofPullRequest(input: {
    readonly workspaceId: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly pullRequest: number;
  }): Promise<SearchedPattern | null>;
}
