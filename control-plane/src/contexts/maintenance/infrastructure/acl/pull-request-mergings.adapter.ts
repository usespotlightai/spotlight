import type { PullRequestSummariesPort } from '@github/application/ports/pull-request-summaries.port';
import type { PullRequestMergingsPort } from '@maintenance/application/ports/pull-request-mergings.port';
import type { PullRequestMerging } from '@maintenance/domain/services/outside-cause';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestMergings implements PullRequestMergingsPort {
  constructor(private readonly summaries: PullRequestSummariesPort) {}

  async of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
  ): Promise<readonly PullRequestMerging[]> {
    if (pullRequests.length === 0) {
      return [];
    }

    const found = await this.summaries.of(
      workspaceId,
      pullRequests.map((each) => PullRequestUrl.of(each)),
    );

    return found.map((each) => ({
      conflicts: each.mergeable === false,
      head: each.head,
      cleanHead: each.cleanHead,
    }));
  }
}
