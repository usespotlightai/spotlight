import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type {
  ConfigPullRequest,
  LiveAgainstChange,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import { PullRequestOpenAtStationError } from '@replays/domain/exceptions/pull-request-open-at-station.error';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type {
  ConfigPullRequestRepository,
  HostPullRequestKey,
} from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import {
  movedFields,
  type ProvedChange,
} from '@replays/domain/services/moved-fields';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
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

export interface ClosedPullRequest extends HostPullRequestEvent {
  readonly merged: boolean;
}

export interface RevertedPullRequest extends HostPullRequestEvent {
  readonly revertedBy: PullRequestUrl;
  readonly reason: string | null;
}

// How long after a merge Spotlight watches for an apply that brings back the config from before it.
const REVERT_WATCHED_FOR_MS = 90 * 24 * 60 * 60 * 1000;

const keyOf = (event: HostPullRequestEvent): HostPullRequestKey | null =>
  event.pullRequest.number === null
    ? null
    : {
        hostId: event.hostId,
        repository: event.repository.value,
        number: event.pullRequest.number,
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
    await this.changed(closed, async (pullRequest) => {
      const next = pullRequest.recordHostClose({
        merged: closed.merged,
        at: closed.at ?? this.clock.now(),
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

  async reopenedOnHost(reopened: HostPullRequestEvent): Promise<void> {
    try {
      await this.changed(reopened, async (pullRequest) =>
        (await this.pullRequests.openAtStation(pullRequest.station.stationId))
          ? pullRequest
          : pullRequest.reopened(reopened.at ?? this.clock.now()),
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
    const live = new Map<string, StationFingerprint | null>();

    for (const pullRequest of merged) {
      const { stationId } = pullRequest.station;

      if (!live.has(stationId.value)) {
        live.set(
          stationId.value,
          (await this.configs.live(lineId, stationId))?.fingerprint ?? null,
        );
      }

      const next = pullRequest.liveSeen(
        live.get(stationId.value) ?? null,
        this.clock.now(),
      );

      if (next !== pullRequest) {
        await this.pullRequests.save(next);
      }
    }
  }

  check(id: ConfigPullRequestId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const pullRequest = await this.pullRequests.find(id);

      if (pullRequest?.current !== 'opened') {
        return;
      }

      const { lineId, stationId } = pullRequest.station;
      const live = await this.configs.live(lineId, stationId);
      const checked = pullRequest.closeIfStale(
        live && (await this.against(pullRequest, live)),
        this.clock.now(),
      );

      if (checked !== pullRequest) {
        await this.pullRequests.save(checked);
      }
    });
  }

  private async against(
    pullRequest: ConfigPullRequest,
    live: LiveConfig,
  ): Promise<LiveAgainstChange> {
    const change = await this.provedChangeOf(pullRequest);

    return {
      fingerprint: live.fingerprint,
      movedFields: change && movedFields(change, live.block),
    };
  }

  // A search's pick writes its candidate over the seed it was tested against; a revert writes that seed back over the pick. Spotlight cannot tell what a judge proposal or a raised ceiling writes from the station block.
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

    return picked && { from: picked.to, to: picked.from };
  }

  private async pickOf(
    searchId: SearchId,
    candidateId: CandidateId,
  ): Promise<ProvedChange | null> {
    const search = await this.searches.find(searchId);

    if (!search) {
      return null;
    }

    const found = await this.candidates.findMany([
      search.seed.candidateId,
      candidateId,
    ]);
    const seed = found.find((each) => each.id.equals(search.seed.candidateId));
    const candidate = found.find((each) => each.id.equals(candidateId));

    return seed && candidate ? { from: seed.block, to: candidate.block } : null;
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

  private async liveSeen(
    pullRequest: ConfigPullRequest,
  ): Promise<ConfigPullRequest> {
    const { lineId, stationId } = pullRequest.station;
    const live = await this.configs.live(lineId, stationId);

    return pullRequest.liveSeen(live?.fingerprint ?? null, this.clock.now());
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
