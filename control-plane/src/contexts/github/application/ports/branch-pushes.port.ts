import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PushOnBaseDto {
  readonly head: string;
  // Whether the head held its base branch's tip as it was when the head was pushed.
  readonly heldBase: boolean;
  // The files the head changed from that tip.
  readonly changed: readonly string[];
  // The files the base changed after that tip, by the branch's next push or `until`.
  readonly baseChangedSince: readonly string[];
}

export const BRANCH_PUSHES = Symbol('BRANCH_PUSHES');

// What the order GitHub took a pull request's pushes and its base's in says of heads pushed to its branch. A head GitHub no longer lists is left out. Null when GitHub's activity does not reach back to the pushes, so the order is unknown.
export interface BranchPushesPort {
  onBase(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    heads: readonly string[],
    until: Date,
  ): Promise<readonly PushOnBaseDto[] | null>;
}
