import type {
  SearchOutcome,
  SearchOutcomesPort,
} from '@replays/application/ports/search-outcomes.port';
import { notReplayProvable } from '@replays/application/rendering/pattern-reproduction';
import { SearchResultWording } from '@replays/application/rendering/search-result-notice';
import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { candidateStagesOf } from '@replays/domain/services/candidate-stages';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

type OutcomePullRequest = NonNullable<SearchOutcome['pullRequest']>;

const pullRequestOf = (pullRequest: ConfigPullRequest): OutcomePullRequest => {
  const url = pullRequest.url?.value ?? null;
  const base = {
    id: pullRequest.id.value,
    candidateId: pullRequest.candidateId?.value ?? '',
    url,
    revert: null,
    canaryRoute: pullRequest.canaryRoute?.kind ?? null,
  };

  switch (pullRequest.current) {
    case 'merged': {
      const { revert } = pullRequest;

      return {
        ...base,
        state: 'merged',
        reason: null,
        at: pullRequest.mergedAt ?? pullRequest.updatedAt,
        revert: revert && {
          at: revert.at,
          by: revert.by?.value ?? null,
          reason: revert.reason,
        },
      };
    }
    case 'closed':
      return {
        ...base,
        state: 'closed',
        reason:
          pullRequest.closedBecause === 'canary-failed'
            ? `Its canary did worse than the live config, so Spotlight closed ${url ?? 'the config pull request'}.`
            : SearchResultWording.pullRequestEnded(
                url,
                pullRequest.closedBecause ?? 'by-person',
              ),
        at: pullRequest.updatedAt,
      };
    case 'failed':
      return {
        ...base,
        state: 'closed',
        reason: SearchResultWording.pullRequestEnded(url, {
          failure: pullRequest.reason?.message ?? 'GitHub refused it.',
        }),
        at: pullRequest.updatedAt,
      };
    case 'blocked':
      return {
        ...base,
        state: 'open',
        reason: SearchResultWording.pullRequestBlocked(
          pullRequest.reason?.message ?? null,
        ),
        at: pullRequest.updatedAt,
      };
    case 'opening':
    case 'opened':
    case 'closing':
      return {
        ...base,
        state: 'open',
        reason: null,
        at: pullRequest.updatedAt,
      };
  }
};

const canaryOf = (canaries: readonly Canary[]): SearchOutcome['canary'] => {
  const ended = firstOf(
    canaries
      .filter((each) => each.end !== null)
      .sort(
        (one, other) =>
          (other.end?.at.getTime() ?? 0) - (one.end?.at.getTime() ?? 0),
      ),
  );
  const end = ended?.end ?? null;

  if (ended === undefined || end === null) {
    return null;
  }

  return {
    id: ended.id.value,
    candidateId: ended.candidateId.value,
    result:
      ended.current === 'passed'
        ? 'passed'
        : ended.current === 'failed' && end.because === 'worse'
          ? 'worse'
          : end.because === 'pattern-unclear'
            ? 'inconclusive'
            : 'other',
    confidence: ended.confidence,
    at: end.at,
  };
};

/** Replays' published reading of what a station search came to, for the lessons another context draws from it. */
export class SearchOutcomes implements SearchOutcomesPort {
  constructor(
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly canaries: CanaryRepository,
  ) {}

  async ofSearch(searchId: string): Promise<SearchOutcome | null> {
    const search = await this.searches.find(SearchId.of(searchId));

    return search ? this.outcomeOf(search) : null;
  }

  async ofPullRequest(pullRequestId: string): Promise<SearchOutcome | null> {
    const pullRequest = await this.pullRequests.find(
      ConfigPullRequestId.of(pullRequestId),
    );
    const searchId = pullRequest?.searchId;
    const search = searchId && (await this.searches.find(searchId));

    return search ? this.outcomeOf(search) : null;
  }

  private async outcomeOf(search: Search): Promise<SearchOutcome | null> {
    const { endedAt } = search;

    if (endedAt === null) {
      return null;
    }

    const stages = candidateStagesOf(search);
    const candidates = await this.candidates.findMany(
      stages.map((each) => each.candidateId),
    );
    const picked = search.pickedCandidate;
    const pullRequest = picked
      ? await this.pullRequests.forCandidate(search.id, picked)
      : null;

    return {
      searchId: search.id.value,
      workspaceId: search.workspaceId.value,
      stationId: search.station.stationId.value,
      asks: [
        ...search.asks.map((each) => each.name.value),
        ...search.requested.map((each) => each.name.value),
      ],
      endedAt,
      notReplayProvable:
        search.stopReason === 'not-replay-provable' && search.aim
          ? notReplayProvable(search.aim)
          : null,
      candidates: stages.flatMap(({ candidateId, stage }) => {
        const candidate = candidates.find((each) =>
          each.id.equals(candidateId),
        );
        const hypothesis = candidate?.search?.hypothesis.value;

        return candidate !== undefined && hypothesis !== undefined
          ? [
              {
                candidateId: candidateId.value,
                hypothesis,
                changes: candidate.changedFrom.changes,
                stage,
              },
            ]
          : [];
      }),
      pullRequest: pullRequest && pullRequestOf(pullRequest),
      canary: pullRequest
        ? canaryOf(await this.canaries.ofPullRequest(pullRequest.id))
        : null,
    };
  }
}
