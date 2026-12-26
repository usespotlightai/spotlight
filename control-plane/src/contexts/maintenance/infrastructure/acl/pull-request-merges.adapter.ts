import type { PullRequestSummariesPort } from '@github/application/ports/pull-request-summaries.port';
import type { PullRequestMergesPort } from '@maintenance/application/ports/pull-request-merges.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestMerges implements PullRequestMergesPort {
  constructor(private readonly summaries: PullRequestSummariesPort) {}

  async mergedAt(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<ReadonlyMap<string, Date>> {
    const summaries = await this.summaries.of(workspaceId, pullRequests);

    return new Map(
      summaries.flatMap((each) =>
        each.mergedAt ? [[each.url, each.mergedAt] as const] : [],
      ),
    );
  }
}
