import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PushOnBaseDto {
  readonly head: string;
  // The files the head changed from the base commit it was built on.
  readonly changed: readonly string[];
  // The files the base changed after that commit, by the branch's next push or `until`: while the run went on, and after it pushed.
  readonly baseChangedSince: readonly string[];
  // The files the base changed after the run started, by the same push; null when its start is unknown or it started on the commit the head was built on.
  readonly baseChangedSinceStart: readonly string[] | null;
}

export const BRANCH_PUSHES = Symbol('BRANCH_PUSHES');

// What the order GitHub took a pull request's pushes and its base's in says of heads pushed to its branch. A head GitHub no longer lists is left out. Null when GitHub's activity does not reach back to the pushes, so the order is unknown.
export interface BranchPushesPort {
  onBase(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    heads: readonly string[],
    until: Date,
    // When the run that pushed the heads started.
    startedAt: Date | null,
  ): Promise<readonly PushOnBaseDto[] | null>;
}
