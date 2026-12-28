import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';

export const PULL_REQUESTS_BEING_OPENED = Symbol('PULL_REQUESTS_BEING_OPENED');

export interface PullRequestsBeingOpenedPort {
  /** Marks the opening in place of an earlier one from the same branch, and drops every outdated mark. */
  begin(opening: PullRequestBeingOpened): Promise<void>;
  on(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: Branch,
  ): Promise<PullRequestBeingOpened | null>;
  /** Ends this opening, and not one that began after it from the same branch. */
  end(opening: PullRequestBeingOpened): Promise<void>;
}
