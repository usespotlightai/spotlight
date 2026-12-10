import type { PullRequestMerging } from '@maintenance/domain/services/outside-cause';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PULL_REQUEST_MERGINGS = Symbol(
  'MAINTENANCE_PULL_REQUEST_MERGINGS',
);

// What GitHub last said of whether the task's pull requests merge into their bases.
export interface PullRequestMergingsPort {
  of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
  ): Promise<readonly PullRequestMerging[]>;
}
