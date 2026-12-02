import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PULL_REQUEST_RECONCILIATION = Symbol(
  'PULL_REQUEST_RECONCILIATION',
);

export interface PullRequestReconciliationPort {
  // Asks GitHub whether the pull request is still open, and applies a merge or a close whose webhook never came, as that webhook would have. It answers whether it applied one.
  reconcile(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<boolean>;
}
