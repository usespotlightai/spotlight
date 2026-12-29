import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type {
  ConfigPullRequest,
  LiveComparison,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type {
  ConfigPullRequestRepository,
  HostPullRequestKey,
} from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  changeStatusOf,
  pickChangeOf,
  type ProvedChange,
  reverseOf,
} from '@replays/domain/services/change-status';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface HostPullRequestEvent {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly pullRequest: PullRequestUrl;
  readonly hostId: number | null;
  readonly at: Date | null;
}

export interface ReopenedPullRequest extends HostPullRequestEvent {
  readonly stateAt: Date | null;
}

export interface ClosedPullRequest extends ReopenedPullRequest {
  readonly merged: boolean;
}

export interface RevertedPullRequest extends HostPullRequestEvent {
  readonly revertedBy: PullRequestUrl;
  readonly reason: string | null;
}

// How long after a merge Spotlight watches for its station to take the config, and for an apply that brings back the one from before it.
export const REVERT_WATCHED_FOR_MS = 90 * 24 * 60 * 60 * 1000;

const keyOf = (event: HostPullRequestEvent): HostPullRequestKey | null =>
  event.pullRequest.number === null
    ? null
    : {
        hostId: event.hostId,
        repository: event.repository.value,
        number: event.pullRequest.number,
      };

// The live config of each station, read once for all the pull requests looked at together.
export type LiveConfigs = Map<string, Promise<LiveConfig | null>>;

// Whether its station has a merged config already; as it was when that cannot be read, since the hourly pass of ReconcileConfigPullRequests looks again.
export const seenLiveOrLater = async (
  follow: Pick<FollowConfigPullRequests, 'liveSeen'>,
  logger: Pick<LoggerPort, 'warn'>,
  merged: ConfigPullRequest,
  live?: LiveConfigs,
): Promise<ConfigPullRequest> => {
  try {
    return await follow.liveSeen(merged, live);
  } catch (error) {
    logger.warn(
      { err: error, pullRequestId: merged.id.value },
      'Could not tell whether a station has a merged config; Spotlight looks again within the hour',
    );
    return merged;
  }
};

export class FollowConfigPullRequests {
  constructor(
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly configs: StationConfigs,
    private readonly searches: SearchRepository,
    private readonly candidates: CandidateRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async closedOnHost(closed: ClosedPullRequest): Promise<void> {
    const at = closed.at ?? this.clock.now();

    await this.changed(closed, async (pullRequest) => {
      const next = pullRequest.recordHostClose({
        merged: closed.merged,
        at,
        stateAt: closed.stateAt ?? at,
      });

      return next.current === 'merged' ? this.liveSeen(next) : next;
    });

    // A merge may have changed the file a pick waits on.
    if (closed.merged) {
      await this.blockedRetried(
        await this.pullRequests.blockedIn(
          closed.workspaceId,
          closed.repository.value,
        ),
      );
    }
  }

  // A person reverted a merged config pull request on GitHub.
  revertedOnHost(reverted: RevertedPullRequest): Promise<void> {
    return this.changed(reverted, (pullRequest) =>
      pullRequest.reverted({
        at: reverted.at ?? this.clock.now(),
        by: reverted.revertedBy,
        reason: reverted.reason,
      }),
    );
  }

  async reopenedOnHost(reopened: ReopenedPullRequest): Promise<void> {
    const at = reopened.at ?? this.clock.now();

    try {
      await this.changed(reopened, async (pullRequest) =>
        !pullRequest.isOpen &&
        (await this.pullRequests.openAtStation(pullRequest.station.stationId))
          ? pullRequest
          : pullRequest.reopened(at, reopened.stateAt ?? at),
      );
    } catch (error) {
      if (!(error instanceof PullRequestOpenAtStationError)) {
        throw error;
      }
    }
  }

  async lineChanged(lineId: LineId): Promise<void> {
    for (const each of await this.pullRequests.openedOnLine(lineId)) {
      await this.check(each.id);
    }

    await this.blockedRetried(await this.pullRequests.blockedOnLine(lineId));

    const merged = await this.pullRequests.mergedOnLine(
      lineId,
      new Date(this.clock.now().getTime() - REVERT_WATCHED_FOR_MS),
    );
    const live: LiveConfigs = new Map();

    for (const pullRequest of merged) {
      const next = await this.liveSeen(pullRequest, live);

      if (next !== pullRequest) {
        await this.pullRequests.save(next);
      }
    }
  }

  // Whether its station has the config of a merged pull request now.
  async liveSeen(
    pullRequest: ConfigPullRequest,
    known: LiveConfigs = new Map(),
  ): Promise<ConfigPullRequest> {
    const { lineId, stationId } = pullRequest.station;
    const live =
      known.get(stationId.value) ?? this.configs.live(lineId, stationId);

    known.set(stationId.value, live);

    return pullRequest.liveSeen(
      await this.liveComparisonOf(pullRequest, await live),
      this.clock.now(),
    );
  }

  // Its station's live config now, as `check` compares it.
  async liveComparison(
    pullRequest: ConfigPullRequest,
  ): Promise<LiveComparison | null> {
    const { lineId, stationId } = pullRequest.station;

    return this.liveComparisonOf(
      pullRequest,
      await this.configs.live(lineId, stationId),
    );
  }

  // True when Spotlight closes it as stale now or already did.
  check(id: ConfigPullRequestId): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const pullRequest = await this.pullRequests.find(id);

      if (pullRequest?.current !== 'opened') {
        return pullRequest?.closedBecause === 'stale';
      }

      const checked = pullRequest.closeIfStale(
        await this.liveComparison(pullRequest),
        this.clock.now(),
      );

      if (checked !== pullRequest) {
        await this.pullRequests.save(checked);
      }

      return checked.closedBecause === 'stale';
    });
  }

  private async liveComparisonOf(
    pullRequest: ConfigPullRequest,
    live: LiveConfig | null,
  ): Promise<LiveComparison | null> {
    if (!live) {
      return null;
    }

    const change = await this.provedChangeOf(pullRequest);

    return {
      fingerprint: live.fingerprint,
      status: change && changeStatusOf(change, live.block),
    };
  }

  // Spotlight cannot tell what a judge proposal or a raised ceiling writes from the station block.
  private async provedChangeOf(
    pullRequest: ConfigPullRequest,
  ): Promise<ProvedChange | null> {
    const { origin } = pullRequest;

    if (origin.kind === 'search') {
      return this.pickOf(origin.searchId, origin.candidateId);
    }
    if (origin.kind !== 'revert') {
      return null;
    }

    const pick = await this.pullRequests.find(origin.reverts);
    const picked =
      pick?.searchId && pick.candidateId
        ? await this.pickOf(pick.searchId, pick.candidateId)
        : null;

    return picked && reverseOf(picked);
  }

  private async pickOf(
    searchId: SearchId,
    candidateId: CandidateId,
  ): Promise<ProvedChange | null> {
    const search = await this.searches.find(searchId);

    return search
      ? pickChangeOf(
          search,
          candidateId,
          await this.candidates.findMany([
            search.seed.candidateId,
            candidateId,
          ]),
        )
      : null;
  }

  private async blockedRetried(
    blocked: readonly ConfigPullRequest[],
  ): Promise<void> {
    for (const each of blocked) {
      await this.transaction.inTransaction(async () => {
        const pullRequest = await this.pullRequests.find(each.id);
        const next = pullRequest && pullRequest.retryBlocked(this.clock.now());

        if (next && next !== pullRequest) {
          await this.pullRequests.save(next);
        }
      });
    }
  }

  private async changed(
    event: HostPullRequestEvent,
    change: (
      pullRequest: ConfigPullRequest,
    ) => ConfigPullRequest | Promise<ConfigPullRequest>,
  ): Promise<void> {
    const key = keyOf(event);

    if (!key) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const pullRequest = await this.pullRequests.fromHost(
        event.workspaceId,
        key,
      );

      if (!pullRequest) {
        return;
      }

      const next = await change(pullRequest);

      if (next !== pullRequest) {
        await this.pullRequests.save(next);
      }
    });
  }
}
