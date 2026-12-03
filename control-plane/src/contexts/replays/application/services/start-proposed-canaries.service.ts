import type { StartCanary } from '@replays/application/services/start-canary.service';
import type { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// A search that proposed a change for a pattern no replay can prove starts its canary once the pull request opens; the line's canary setting and one canary a station still hold.
export class StartProposedCanaries {
  constructor(
    private readonly searches: SearchRepository,
    private readonly pullRequests: ConfigPullRequestRepository,
    private readonly starting: StartCanary,
    private readonly logger: LoggerPort,
  ) {}

  async pullRequestOpened(event: ConfigPullRequestOpened): Promise<void> {
    const pullRequest = await this.pullRequests.find(event.pullRequestId);
    const search =
      pullRequest && (await this.searches.find(pullRequest.searchId));

    if (!pullRequest || !search?.aim?.provesOnCanary) {
      return;
    }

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
    }
  }
}
