import type {
  MemoryRoute,
  RetirementOutcome,
  RetirementRoute,
  RevertOutcome,
  RevertRoute,
  RoutesPort,
  RouteOutcome,
  SearchAsk,
  SearchProgress,
  SearchPullRequest,
  SearchRoute,
  SearchWithdrawal,
} from '@maintenance/application/ports/routes.port';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { searchAskNameOf } from '@maintenance/infrastructure/acl/search-ask-name';
import { searchedPatternOf } from '@maintenance/infrastructure/acl/searched-pattern';
import type { ProposedMemoriesPort } from '@memory/application/ports/proposed-memories.port';
import type { RetirementProposalsPort } from '@memory/application/ports/retirement-proposals.port';
import type { ConfigRevertsPort } from '@replays/application/ports/config-reverts.port';
import type {
  StationSearchPullRequest,
  StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const candidateNameOf = (route: { readonly patternId: PatternId }): string =>
  searchAskNameOf(route.patternId);

const canaryOf = (
  pullRequest: StationSearchPullRequest,
): Pick<SearchPullRequest, 'canary'> =>
  pullRequest.canary && nonEmpty(pullRequest.url)
    ? {
        canary: {
          pullRequest: PullRequestUrl.of(pullRequest.url),
          verdict: pullRequest.canary.verdict,
          confidence: pullRequest.canary.confidence,
          at: pullRequest.canary.at,
          from: pullRequest.canary.from,
        },
      }
    : {};

const stateOf = (pullRequest: StationSearchPullRequest): SearchPullRequest => {
  switch (pullRequest.state) {
    case 'open':
      return {
        state: 'open',
        url: nonEmpty(pullRequest.url)
          ? PullRequestUrl.of(pullRequest.url)
          : null,
      };
    case 'blocked':
      return {
        state: 'blocked',
        reason: pullRequest.reason,
        since: pullRequest.since,
      };
    case 'closed':
      return { state: 'closed', reason: pullRequest.reason };
    case 'merged': {
      const { revert } = pullRequest;

      return {
        state: 'merged',
        url: PullRequestUrl.of(pullRequest.url),
        repository: pullRequest.repository,
        path: pullRequest.path,
        mergedAt: pullRequest.mergedAt,
        basedOn: pullRequest.basedOn,
        fingerprint: pullRequest.proposing,
        appliedAt: pullRequest.appliedAt,
        revert: revert && {
          at: revert.at,
          by: nonEmpty(revert.by) ? PullRequestUrl.of(revert.by) : null,
          reason: revert.reason,
        },
      };
    }
  }
};

const pullRequestOf = (
  pullRequest: StationSearchPullRequest,
): SearchPullRequest => ({
  ...stateOf(pullRequest),
  ...canaryOf(pullRequest),
});

export class Routes implements RoutesPort {
  constructor(
    private readonly searches: StationSearchRequestsPort,
    private readonly memories: ProposedMemoriesPort,
    private readonly retirements: RetirementProposalsPort,
    private readonly reverts: ConfigRevertsPort,
  ) {}

  async revert(route: RevertRoute): Promise<RevertOutcome> {
    const outcome = await this.reverts.propose({
      workspaceId: route.workspaceId.value,
      pullRequest: route.pullRequest.value,
    });

    return outcome.outcome === 'refused'
      ? { outcome: 'refused', reason: outcome.reason }
      : { outcome: 'proposed' };
  }

  async search(route: SearchRoute): Promise<RouteOutcome> {
    const outcome = await this.searches.request({
      workspaceId: route.workspaceId.value,
      teamId: route.teamId.value,
      lineId: route.lineId.value,
      stationId: route.stationId.value,
      requester: route.requester?.value ?? null,
      name: candidateNameOf(route),
      hypothesis: route.hypothesis,
      pattern: route.evidence && searchedPatternOf(route.evidence),
    });

    return outcome.outcome === 'refused'
      ? { outcome: 'refused', reason: outcome.reason, retryAt: outcome.retryAt }
      : { outcome: 'requested' };
  }

  async progress(ask: SearchAsk): Promise<SearchProgress> {
    const progress = await this.searches.progress({
      workspaceId: ask.workspaceId.value,
      stationId: ask.stationId.value,
      name: candidateNameOf(ask),
    });

    switch (progress.state) {
      case 'ended':
        return {
          state: 'ended',
          reason: progress.reason,
          waitsFor: progress.waitsFor,
          comparedOn: progress.comparedOn,
          handOver: progress.handOver && {
            ...progress.handOver,
            changes: progress.handOver.changes.map((each) => ({ ...each })),
          },
        };
      case 'proposed':
        return {
          state: 'proposed',
          pullRequest: pullRequestOf(progress.pullRequest),
        };
      case 'waiting':
        return { state: 'waiting', reason: progress.reason };
      case 'searching':
      case 'gone':
        return { state: progress.state };
    }
  }

  withdraw(withdrawal: SearchWithdrawal): Promise<void> {
    return this.searches.withdraw({
      workspaceId: withdrawal.workspaceId.value,
      stationId: withdrawal.stationId.value,
      names: withdrawal.patternIds.map((patternId) =>
        candidateNameOf({ patternId }),
      ),
    });
  }

  remember(route: MemoryRoute): Promise<string> {
    return this.memories.propose({
      workspaceId: route.workspaceId.value,
      teamId: route.teamId.value,
      lineId: route.lineId.value,
      taskId: route.taskId.value,
      runId: route.runId.value,
      cites: route.cites,
      body: route.body,
    });
  }

  retire(route: RetirementRoute): Promise<RetirementOutcome> {
    return this.retirements.propose({
      workspaceId: route.workspaceId.value,
      teamId: route.teamId.value,
      revisionId: route.revisionId,
      reason: route.reason,
    });
  }
}
