import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { PullRequestHead } from '@replays/domain/value-objects/asked-push.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestHeads implements PullRequestHeadsPort {
  constructor(
    private readonly pullRequests: PullRequestPort,
    private readonly branches: BranchActivityPort,
  ) {}

  async headOf(
    workspaceId: WorkspaceId,
    pullRequest: { readonly repository: Repository; readonly number: number },
  ): Promise<PullRequestHead | null> {
    const { head, mergeCommit } = await this.pullRequests.statusOf({
      workspaceId,
      ...pullRequest,
    });

    return head === null ? null : { commit: head, merged: mergeCommit };
  }

  async lastSharedBy(
    workspaceId: WorkspaceId,
    repository: Repository,
    head: string,
    commit: string,
  ): Promise<string | null> {
    const { mergeBase } = await this.branches.compared(
      workspaceId,
      repository,
      head,
      commit,
    );

    return mergeBase;
  }
}
