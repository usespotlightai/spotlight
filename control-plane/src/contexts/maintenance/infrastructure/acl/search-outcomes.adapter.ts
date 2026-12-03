import type { SearchOutcomesPort } from '@maintenance/application/ports/search-outcomes.port';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type {
  CandidateStage,
  SearchOutcome,
} from '@maintenance/domain/value-objects/search-outcome';
import { patternAskingAs } from '@maintenance/infrastructure/acl/search-ask-name';
import type {
  SearchOutcome as ReplaysSearchOutcome,
  SearchOutcomesPort as ReplaysSearchOutcomesPort,
} from '@replays/application/ports/search-outcomes.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const patternIdsOfAsks = (asks: readonly string[]): PatternId[] => [
  ...new Map(
    asks
      .map(patternAskingAs)
      .filter((each): each is PatternId => each !== null)
      .map((each) => [each.value, each] as const),
  ).values(),
];

const outcomeOf = (
  outcome: ReplaysSearchOutcome | null,
): SearchOutcome | null => {
  const patternIds = outcome ? patternIdsOfAsks(outcome.asks) : [];

  if (!outcome || patternIds.length === 0) {
    return null;
  }

  const { pullRequest } = outcome;

  return {
    searchId: outcome.searchId,
    stationId: StationId.of(outcome.stationId),
    patternIds,
    endedAt: outcome.endedAt,
    notReplayProvable: outcome.notReplayProvable,
    candidates: outcome.candidates.map((each) => ({
      change: {
        candidateId: each.candidateId,
        hypothesis: each.hypothesis,
        diff: each.changes,
      },
      stage: each.stage satisfies CandidateStage,
    })),
    pullRequest: pullRequest && {
      candidateId: pullRequest.candidateId,
      ref: pullRequest.url ?? pullRequest.id,
      state: pullRequest.state,
      reason: pullRequest.reason,
      at: pullRequest.at,
      revert: pullRequest.revert,
      canaryRoute: pullRequest.canaryRoute,
    },
    canary: outcome.canary,
  };
};

export class SearchOutcomes implements SearchOutcomesPort {
  constructor(private readonly outcomes: ReplaysSearchOutcomesPort) {}

  async ofSearch(searchId: string): Promise<SearchOutcome | null> {
    return outcomeOf(await this.outcomes.ofSearch(searchId));
  }

  async ofPullRequest(pullRequestId: string): Promise<SearchOutcome | null> {
    return outcomeOf(await this.outcomes.ofPullRequest(pullRequestId));
  }
}
