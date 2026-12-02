import type { CheckRunsPort } from '@github/application/ports/check-runs.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';

export class GitHubPullRequestChecks implements PullRequestChecksPort {
  constructor(
    private readonly checkRuns: CheckRunsPort,
    private readonly logger: LoggerPort,
  ) {}

  async onHeads(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<readonly PullRequestChecks[]> {
    const read = await Promise.allSettled(
      pullRequests.map(async (pullRequest) => {
        const head = await this.checkRuns.headState(workspaceId, pullRequest);

        return PullRequestChecks.of({
          pullRequest,
          state: head.state,
          failed: head.checks
            .filter((each) => each.state === 'failed')
            .map((each) => each.name),
        });
      }),
    );

    return read.flatMap((each, index) => {
      if (each.status === 'fulfilled') {
        return [each.value];
      }

      this.logger.warn(
        {
          workspaceId: workspaceId.value,
          pullRequest: pullRequests[index]?.value,
          error:
            each.reason instanceof Error ? each.reason.message : each.reason,
        },
        'Could not read the checks on the head of a pull request',
      );

      return [];
    });
  }
}
