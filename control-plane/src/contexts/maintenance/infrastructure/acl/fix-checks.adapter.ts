import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  FixCheck,
  FixChecksPort,
} from '@maintenance/application/ports/fix-checks.port';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class FixChecks implements FixChecksPort {
  constructor(
    private readonly checkRuns: CheckRunsPort,
    private readonly pullRequests: PullRequestPort,
  ) {}

  async openHeadOf(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<string | null> {
    const url = PullRequestUrl.of(pullRequest);
    const repository = url.repository;
    const number = url.number;

    if (!repository || number === null) {
      throw new InvalidPullRequestError(
        `at ${pullRequest} is not a GitHub pull request`,
      );
    }

    const status = await this.pullRequests.statusOf({
      workspaceId,
      repository,
      number,
    });

    return status.state === 'open' ? status.head : null;
  }

  publish(
    workspaceId: WorkspaceId,
    pullRequest: string,
    check: FixCheck,
  ): Promise<void> {
    return this.checkRuns.publish(workspaceId, PullRequestUrl.of(pullRequest), {
      name: check.name,
      head: check.head,
      conclusion: check.conclusion,
      title: check.title,
      summary: check.summary,
    });
  }
}
