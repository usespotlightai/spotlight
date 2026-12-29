import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import { ProposedCanaryComments } from '@replays/application/rendering/proposed-canary-comments';
import {
  type PullRequestStanding,
  standingOf,
} from '@replays/application/services/pull-request-standing';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import type { StationConfigs } from '@replays/application/services/station-configs.service';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// Why a removal that is open, as far as GitHub says, did not merge.
const unmergedComment = (
  asked: boolean,
  { state, newest }: PullRequestStanding,
): string => {
  if (newest === 'other') {
    return ProposedCanaryComments.newerCommit();
  }
  if (!asked) {
    return ProposedCanaryComments.mergeNotTried();
  }

  return state === 'unknown'
    ? ProposedCanaryComments.mergeUnanswered()
    : ProposedCanaryComments.notMerged();
};

// A change proposed for a canary goes on as its pull request's canary route says once it opens: its canary starts (the line's canary setting and one canary a station still hold), Spotlight merges an unused skill's removal when the line's onPass says so, or a person judges it.
// When Spotlight cannot do what the body says, it says so on the pull request.
export class StartProposedCanaries {
  constructor(
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly starting: StartCanary,
    private readonly configs: ConfigRepositoryPort,
    private readonly stations: StationConfigs,
    private readonly logger: LoggerPort,
  ) {}

  async pullRequestOpened(event: ConfigPullRequestOpened): Promise<void> {
    const pullRequest = await this.pullRequests.find(event.pullRequestId);
    const route = pullRequest?.canaryRoute;

    if (pullRequest?.current !== 'opened' || !route) {
      return;
    }

    switch (route.kind) {
      case 'canary':
        return this.started(pullRequest);
      case 'unused-removal':
        return route.onPass === 'merge'
          ? this.merged(pullRequest, true)
          : undefined;
      case 'person':
        return route.because === 'other-commit'
          ? this.commented(pullRequest, ProposedCanaryComments.otherCommit())
          : undefined;
    }
  }

  private async started(pullRequest: ConfigPullRequest): Promise<void> {
    const started = await this.starting.start(pullRequest.id, {
      by: 'spotlight',
    });

    if (started.outcome === 'refused') {
      this.logger.info(
        {
          pullRequestId: pullRequest.id.value,
          reason: started.reason,
          detail: started.detail,
        },
        'A config pull request proposed for a canary runs none yet: a person can start it, or approve the pull request',
      );
      await this.commented(
        pullRequest,
        ProposedCanaryComments.notStarted(started),
      );
    }
  }

  // Tried again on each check with GitHub while it stays open; only the first refusal is said on the pull request.
  async mergedLater(pullRequest: ConfigPullRequest): Promise<void> {
    const route = pullRequest.canaryRoute;

    if (
      pullRequest.current === 'opened' &&
      route?.kind === 'unused-removal' &&
      route.onPass === 'merge'
    ) {
      await this.merged(pullRequest, false);
    }
  }

  // Only the commit Spotlight opened it with merges, and only while the station still runs the config it was based on.
  private async merged(
    pullRequest: ConfigPullRequest,
    sayRefusal: boolean,
  ): Promise<void> {
    const at = pullRequest.hostPullRequest;
    const head = pullRequest.lastCommit;
    const { lineId, stationId } = pullRequest.station;

    if (!at || head === null) {
      return;
    }

    let asked = false;

    try {
      const status = await this.configs.statusOf(pullRequest.workspaceId, at);

      if (status.state !== 'open') {
        return;
      }
      if (status.head !== null && status.head !== head) {
        if (sayRefusal) {
          await this.commented(
            pullRequest,
            ProposedCanaryComments.newerCommit(),
          );
        }
        return;
      }

      const live = await this.stations.live(lineId, stationId);

      if (
        !pullRequest.basedOn ||
        !live?.fingerprint.equals(pullRequest.basedOn)
      ) {
        if (sayRefusal) {
          await this.commented(pullRequest, ProposedCanaryComments.notMerged());
        }
        return;
      }

      asked = true;
      await this.configs.merged(pullRequest.workspaceId, at, head);
    } catch (error) {
      this.logger.warn(
        { err: error, pullRequestId: pullRequest.id.value },
        'An unused skill’s removal could not be merged: it waits for a person',
      );
      if (!sayRefusal) {
        return;
      }

      const standing = await standingOf(
        this.configs,
        this.logger,
        pullRequest.workspaceId,
        at,
        head,
      );

      if (standing.state === 'open' || standing.state === 'unknown') {
        await this.commented(pullRequest, unmergedComment(asked, standing));
      }
    }
  }

  private async commented(
    pullRequest: ConfigPullRequest,
    body: string,
  ): Promise<void> {
    const at = pullRequest.hostPullRequest;

    if (!at) {
      return;
    }

    await this.configs
      .commented(pullRequest.workspaceId, at, body)
      .catch((error: unknown) =>
        this.logger.warn(
          { err: error, pullRequestId: pullRequest.id.value },
          'Spotlight could not comment on a config pull request',
        ),
      );
  }
}
