import type { SentBack } from '@github/domain/services/pushes-on-base';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PushOnBaseDto {
  readonly head: string;
  // The base took work under the head: after the push, by the branch's next push or the send-back, it changed a file the head changed. Work the base held before the push is left out: the run could have taken it.
  readonly baseMoved: boolean;
}

export const BRANCH_PUSHES = Symbol('BRANCH_PUSHES');

// What the order GitHub took a pull request's pushes and its base's in says of heads pushed to its branch. A head GitHub no longer lists is left out. Null when GitHub's activity does not reach back to the pushes, so the order is unknown.
export interface BranchPushesPort {
  onBase(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    heads: readonly string[],
    sentBack: SentBack,
  ): Promise<readonly PushOnBaseDto[] | null>;

  // The same of heads pushed to a branch that has no pull request yet, as one an agent's review sends back before it opens one. A null base is the repository's default branch.
  onBranch(
    workspaceId: WorkspaceId,
    on: {
      readonly repository: Repository;
      readonly branch: string;
      readonly base: string | null;
    },
    heads: readonly string[],
    sentBack: SentBack,
  ): Promise<readonly PushOnBaseDto[] | null>;
}
