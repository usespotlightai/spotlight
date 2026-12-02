import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';

export interface PullRequestChecksPort {
  /** The checks on the head commit of each pull request. A pull request whose checks could not be read is left out, so the caller can tell it from one with no checks (state `none`). */
  onHeads(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<readonly PullRequestChecks[]>;
}

export const PULL_REQUEST_CHECKS = Symbol('PULL_REQUEST_CHECKS');
