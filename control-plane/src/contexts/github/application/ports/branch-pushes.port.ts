import type { SentBack } from '@github/domain/services/pushes-on-base';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PushOnBaseDto {
  readonly head: string;
  // The files the head changed from the base commit it was built on.
  readonly changed: readonly string[];
  // The files the base changed after the head was pushed, by the branch's next push or the send-back. Work the base held before the push is left out: the run could have taken it.
  readonly baseChangedAfterPush: readonly string[];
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
}
