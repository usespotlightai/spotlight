import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';

export const PULL_REQUESTS_BEING_OPENED = Symbol('PULL_REQUESTS_BEING_OPENED');

export interface PullRequestsBeingOpenedPort {
  /** Marks the opening, beside others from the same branch, and drops every outdated mark. */
  begin(opening: PullRequestBeingOpened): Promise<void>;
  /** The newest from the branch, as it holds pushes the longest. */
  newestOn(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: Branch,
  ): Promise<PullRequestBeingOpened | null>;
  /** Ends this opening, and no other from the same branch. */
  end(opening: PullRequestBeingOpened): Promise<void>;
}
