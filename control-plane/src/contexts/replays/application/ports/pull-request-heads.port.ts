import type { PullRequestHead } from '@replays/domain/value-objects/asked-push.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PULL_REQUEST_HEADS = Symbol('REPLAYS_PULL_REQUEST_HEADS');

export interface PullRequestHeadsPort {
  // Null when the code host does not say.
  headOf(
    workspaceId: WorkspaceId,
    pullRequest: { readonly repository: Repository; readonly number: number },
  ): Promise<PullRequestHead | null>;

  // The newest commit that both hold, or null when the code host does not say.
  lastSharedBy(
    workspaceId: WorkspaceId,
    repository: Repository,
    head: string,
    commit: string,
  ): Promise<string | null>;

  // Whether the branch the pull request merges into, or the default branch, holds the commit.
  isOnBaseOrDefault(
    workspaceId: WorkspaceId,
    pullRequest: { readonly repository: Repository; readonly number: number },
    commit: string,
  ): Promise<boolean>;
}
