import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PULL_REQUEST_MERGES = Symbol('MAINTENANCE_PULL_REQUEST_MERGES');

export interface PullRequestMergesPort {
  // When each pull request merged, by its link, as Spotlight keeps it. One that did not merge, that Spotlight does not keep, or that GitHub gave no time for is left out.
  mergedAt(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<ReadonlyMap<string, Date>>;
}
