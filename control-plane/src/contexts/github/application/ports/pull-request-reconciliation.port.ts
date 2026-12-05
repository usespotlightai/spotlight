import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PULL_REQUEST_RECONCILIATION = Symbol(
  'PULL_REQUEST_RECONCILIATION',
);

export interface PullRequestReconciliationPort {
  // Asks GitHub whether the pull request is still open, and applies a merge or a close whose webhook never came, as that webhook would have. A pull request Spotlight never heard of is taken in as its webhooks would have. It answers whether it applied anything.
  reconcile(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<boolean>;

  // Asks GitHub for the pull request last opened from the branch, open or closed, and names it if Spotlight never heard of it.
  newestFromBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<PullRequestUrl | null>;
}
