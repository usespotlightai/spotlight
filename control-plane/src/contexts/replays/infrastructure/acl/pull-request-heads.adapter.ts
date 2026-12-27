import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { PullRequestHead } from '@replays/domain/value-objects/asked-push.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestHeads implements PullRequestHeadsPort {
  constructor(
    private readonly pullRequests: PullRequestPort,
    private readonly branches: BranchActivityPort,
    private readonly settings: RepositorySettingsPort,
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

  async isOnBaseOrDefault(
    workspaceId: WorkspaceId,
    pullRequest: { readonly repository: Repository; readonly number: number },
    commit: string,
  ): Promise<boolean> {
    const { repository } = pullRequest;
    const [{ base, branch }, defaultBranch] = await Promise.all([
      this.pullRequests.mergeabilityOf({ workspaceId, ...pullRequest }),
      this.settings.defaultBranchNameOf(workspaceId, repository),
    ]);

    if (base === null) {
      throw new Error('GitHub did not name the base of the pull request');
    }

    // A pull request that merges the default branch, such as a release, has all its pushes there.
    const asked = branch === defaultBranch ? [base] : [base, defaultBranch];
    const shared = await Promise.all(
      [...new Set(asked)].map((each) =>
        this.lastSharedBy(workspaceId, repository, each, commit),
      ),
    );

    if (shared.some((each) => each?.startsWith(commit))) {
      return true;
    }
    if (shared.includes(null)) {
      throw new Error('GitHub did not say if the base holds the commit');
    }

    return false;
  }
}
