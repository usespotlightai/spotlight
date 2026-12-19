import type {
  StationSearchAsk,
  StationLiveAsk,
  StationLiveConfig,
  StationSearchHandOver,
  StationSearchProgress,
  StationSearchPullRequest,
  StationSearchRequest,
  StationSearchRequestOutcome,
  StationSearchRequestsPort,
  StationSearchWithdrawal,
} from '@replays/application/ports/station-search-requests.port';
import {
  notReplayProvable,
  patternUnmeasured,
} from '@replays/application/rendering/pattern-reproduction';
import { SearchResultWording } from '@replays/application/rendering/search-result-notice';
import { patternAimOf } from '@replays/application/services/pattern-aim-of';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  type SearchEndWithoutChange,
  type LeftCandidate,
  searchAskProgressOf,
  waitsForOf,
} from '@replays/domain/services/search-ask-progress';
import { requestRetryAt } from '@replays/domain/services/search-schedule';
import type { CanaryEnding } from '@replays/domain/value-objects/canary-state';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

// A pick whose pull request Spotlight has not opened yet reads as open.
const pullRequestOf = (
  pullRequest: ConfigPullRequest | null,
): DistributiveOmit<StationSearchPullRequest, 'canary'> => {
  const url = pullRequest?.url?.value ?? null;

  if (!pullRequest) {
    return { state: 'open', url };
  }

  const { repository, path, mergedAt, revert } = pullRequest;

  switch (pullRequest.current) {
    case 'merged':
      if (url === null || !repository || !path || !mergedAt) {
        throw new InconsistentStateError(
          'config pull request',
          'merged without its link, file or merge time',
        );
      }

      return {
        state: 'merged',
        url,
        repository: repository.value,
        path,
        mergedAt,
        basedOn: pullRequest.basedOn?.value ?? null,
        proposing: pullRequest.proposing?.value ?? null,
        appliedAt: pullRequest.appliedAt,
        revert: revert && {
          at: revert.at,
          by: revert.by?.value ?? null,
          reason: revert.reason,
        },
      };
    case 'closed':
      return {
        state: 'closed',
        url,
        reason: SearchResultWording.pullRequestEnded(
          url,
          pullRequest.closedBecause ?? 'by-person',
        ),
      };
    case 'failed':
      return {
        state: 'closed',
        url,
        reason: SearchResultWording.pullRequestEnded(url, {
          failure: pullRequest.reason?.message ?? 'GitHub refused it.',
        }),
      };
    case 'blocked':
      return {
        state: 'blocked',
        url: null,
        reason: SearchResultWording.fixBlocked(),
        since: pullRequest.blockedSince ?? pullRequest.updatedAt,
      };
    case 'opening':
    case 'opened':
    case 'closing':
      return { state: 'open', url };
  }
};

const canaryVerdictOf = (
  because: CanaryEnding | undefined,
): 'helped' | 'hurt' | 'inconclusive' | null => {
  switch (because) {
    case 'improved':
    case 'likely-improved':
      return 'helped';
    case 'worse':
      return 'hurt';
    case 'pattern-unclear':
      return 'inconclusive';
    case 'no-worse':
    case 'costlier':
    case 'window-ended':
    case 'stopped-by-person':
    case 'pull-request-merged':
    case 'pull-request-closed':
    case 'live-changed':
    case 'canary-off':
    case undefined:
      return null;
  }
};

const reasonOf = (end: SearchEndWithoutChange): string => {
  if (end.kind === 'stopped' && end.aim !== null) {
    if (end.reason === 'not-replay-provable') {
      return notReplayProvable(end.aim);
    }
    if (end.reason === 'pattern-unmeasured') {
      return patternUnmeasured(end.aim);
    }
  }

  return SearchResultWording.endedWithoutChange(end);
};

const SEARCHED_AGAIN =
  'That is no verdict on what it was asked to fix, so Spotlight asks for another search after a day.';

const endedOf = (
  end: SearchEndWithoutChange,
  comparedOn: string | null,
  handOver: StationSearchHandOver | null,
): StationSearchProgress => {
  const waitsFor = waitsForOf(end);
  const reason = reasonOf(end);

  return {
    state: 'ended',
    reason:
      waitsFor === 'retry' &&
      !(end.kind === 'stopped' && end.reason === 'pattern-unmeasured')
        ? `${reason} ${SEARCHED_AGAIN}`
        : reason,
    waitsFor,
    comparedOn,
    handOver,
  };
};

export class StationSearchRequests implements StationSearchRequestsPort {
  constructor(
    private readonly tests: StationChangeTests,
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly canaries: CanaryRepository,
    private readonly candidates: CandidateRepository,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  // The pull request, and the verdict of its newest canary that said something of the pattern; an unused skill's removal merged without one, as no canary could decide, stands at helped with medium confidence.
  private async withCanary(
    pullRequest: ConfigPullRequest | null,
  ): Promise<StationSearchPullRequest> {
    // A pass on no worse says nothing of the pattern, nor does a cost failure.
    const concluded = pullRequest
      ? firstOf(
          (await this.canaries.ofPullRequest(pullRequest.id))
            .flatMap((each) => {
              const verdict = canaryVerdictOf(each.end?.because);
              const { confidence, end } = each;

              return verdict && confidence && end
                ? [{ verdict, confidence, at: end.at, from: 'canary' as const }]
                : [];
            })
            .sort((one, other) => other.at.getTime() - one.at.getTime()),
        )
      : undefined;
    const vouched =
      pullRequest?.canaryRoute?.kind === 'unused-removal' &&
      pullRequest.mergedAt
        ? {
            verdict: 'helped' as const,
            confidence: 'medium' as const,
            at: pullRequest.mergedAt,
            from: 'unused-removal' as const,
          }
        : null;

    return {
      ...pullRequestOf(pullRequest),
      canary: concluded ?? vouched,
    };
  }

  async liveConfig(at: StationLiveAsk): Promise<StationLiveConfig | null> {
    const lineId = LineId.of(at.lineId);
    const stationId = StationId.of(at.stationId);
    const live = await this.tests.liveFingerprints(lineId, stationId);

    if (!live) {
      return null;
    }

    const merged = await this.pullRequests.mergedAt(stationId);
    // The pull request that made the live run config: past a judge's or a ceiling's merged after it, to the one whose config they were based on, when one proposed it (R11-P1-102).
    const passed = new Set<string>();
    const newestProposing = (fingerprint: StationFingerprint) =>
      firstOf(
        merged
          .filter(
            (each) =>
              each.url !== null &&
              !passed.has(each.id.value) &&
              each.proposing?.equals(fingerprint) === true,
          )
          .sort(
            (one, other) =>
              (other.mergedAt?.getTime() ?? 0) - (one.mergedAt?.getTime() ?? 0),
          ),
      );
    let newest = newestProposing(live.fingerprint);

    while (newest && !newest.changesRunConfig && newest.basedOn !== null) {
      passed.add(newest.id.value);

      const before = newestProposing(newest.basedOn);

      if (!before) {
        break;
      }

      newest = before;
    }

    const url = newest?.url ?? null;
    const searchIds = [
      ...new Map(
        merged.flatMap((each) =>
          each.searchId ? [[each.searchId.value, each.searchId] as const] : [],
        ),
      ).values(),
    ];
    // The candidate names asked of each search, by its id.
    const asks = new Map(
      await Promise.all(
        searchIds.map(async (each) => {
          const search = await this.searches.find(each);

          return [
            each.value,
            search ? search.asks.map((ask) => ask.name.value) : [],
          ] as const;
        }),
      ),
    );

    return {
      fingerprint: live.fingerprint.value,
      agentFingerprint: live.agentFingerprint.value,
      pullRequest:
        newest && url
          ? {
              url: url.value,
              searchId: newest.searchId?.value ?? null,
              appliedAt: newest.appliedAt,
              asks: newest.searchId
                ? (asks.get(newest.searchId.value) ?? [])
                : [],
            }
          : null,
      searchedFor: [...asks.values()].flat(),
    };
  }

  async request(
    request: StationSearchRequest,
  ): Promise<StationSearchRequestOutcome> {
    const outcome = await this.tests.request({
      workspaceId: WorkspaceId.of(request.workspaceId),
      teamId: TeamId.of(request.teamId),
      lineId: LineId.of(request.lineId),
      stationId: StationId.of(request.stationId),
      requester:
        request.requester === null ? null : UserId.of(request.requester),
      mode: 'search',
      name: request.name,
      hypothesis: request.hypothesis,
      fields: {},
      pattern: request.pattern ? patternAimOf(request.pattern) : null,
    });

    const now = this.clock.now();

    switch (outcome.outcome) {
      case 'started':
      case 'joined':
        return { outcome: outcome.outcome };
      case 'refused':
        return {
          outcome: 'refused',
          reason: outcome.reason,
          retryAt: requestRetryAt(outcome.code === 'request-limit', now),
        };
      case 'invalid':
        return {
          outcome: 'refused',
          reason: outcome.problems.map((problem) => problem.reason).join('; '),
          retryAt: requestRetryAt(false, now),
        };
    }
  }

  async progress(ask: StationSearchAsk): Promise<StationSearchProgress> {
    const workspaceId = WorkspaceId.of(ask.workspaceId);
    const progress = searchAskProgressOf(
      (await this.searches.ofStation(StationId.of(ask.stationId))).filter(
        (each) => each.workspaceId.equals(workspaceId),
      ),
      ask.name,
    );

    switch (progress.state) {
      case 'ended':
        return endedOf(
          progress.end,
          progress.comparedOn,
          await this.handOverOf(progress.left),
        );
      case 'proposed':
        return {
          state: 'proposed',
          pullRequest: await this.withCanary(
            await this.pullRequests.forCandidate(
              progress.searchId,
              progress.candidateId,
            ),
          ),
        };
      // A pick that waits for another config pull request is kept, as one the file stops is: the pattern stays with its search (R11-P1-104).
      case 'pick-waiting': {
        const open = await this.pullRequests.openOfStation(
          StationId.of(ask.stationId),
        );

        return {
          state: 'proposed',
          pullRequest: {
            state: 'blocked',
            url: null,
            reason: SearchResultWording.waitingForPullRequest(
              open?.url?.number ?? null,
            ),
            // The pick waits from when it finished, or from when the other pull request opened, if later.
            since:
              open && open.createdAt > progress.since
                ? open.createdAt
                : progress.since,
            canary: null,
          },
        };
      }
      case 'waiting':
        return {
          state: 'waiting',
          reason: SearchResultWording.waitingForGateTasks(
            progress.missing,
            progress.needed,
            progress.until,
          ),
        };
      case 'searching':
      case 'gone':
        return { state: progress.state };
    }
  }

  private async handOverOf(
    left: LeftCandidate | undefined,
  ): Promise<StationSearchHandOver | null> {
    const candidate = left
      ? await this.candidates.find(left.candidateId)
      : null;

    return left && candidate
      ? {
          searchId: left.searchId.value,
          candidate: left.name,
          evidence: SearchResultWording.leftToAPerson(left.name, left.gate),
          changes: candidate.changedFrom.changes.map((each) => ({ ...each })),
        }
      : null;
  }

  async withdraw(withdrawal: StationSearchWithdrawal): Promise<void> {
    const workspaceId = WorkspaceId.of(withdrawal.workspaceId);
    const stationId = StationId.of(withdrawal.stationId);
    const active = await this.searches.activeAtStation(stationId);
    const waiting = (await this.searches.waiting()).filter((each) =>
      each.station.stationId.equals(stationId),
    );

    for (const search of [...(active ? [active] : []), ...waiting]) {
      if (search.workspaceId.equals(workspaceId)) {
        await this.withdrawn(search.id, withdrawal.names, workspaceId);
      }
    }
  }

  private withdrawn(
    searchId: SearchId,
    names: readonly string[],
    workspaceId: WorkspaceId,
  ): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const locked = await this.searches.locked(searchId);

      if (!locked) {
        return;
      }

      const withdrawn = locked.withdrawn(
        names,
        this.clock.now(),
        ChangeActor.spotlight(workspaceId),
      );

      if (withdrawn !== locked) {
        await this.searches.save(withdrawn);
      }
    });
  }
}
