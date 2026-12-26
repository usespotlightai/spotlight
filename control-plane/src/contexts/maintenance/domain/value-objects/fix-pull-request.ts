import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** A pull request of the task a pattern was filed to. mergedAt: when it merged, when that is known. */
export interface FixPullRequest {
  readonly merged: boolean;
  readonly closed: boolean;
  readonly mergedAt?: Date | null;
}

export interface NamedFixPullRequest extends FixPullRequest {
  readonly url: PullRequestUrl;
}

/** The task that fixes a pattern, with every pull request it has. */
export interface FixTask {
  readonly id: TaskId;
  readonly pullRequests: readonly NamedFixPullRequest[];
}

/** Whether a task has pull requests, and each of them merged or closed. */
export const allEnded = (pullRequests: readonly FixPullRequest[]): boolean =>
  pullRequests.length > 0 &&
  pullRequests.every((each) => each.merged || each.closed);

/** When the last of the pull requests merged: the fix is whole from then, however late Spotlight hears of it. Null when none merged, or when nothing says when. */
export const lastMergedAt = (
  pullRequests: readonly FixPullRequest[],
): Date | null => {
  const times = pullRequests.flatMap((each) =>
    each.merged && each.mergedAt ? [each.mergedAt.getTime()] : [],
  );

  return times.length > 0 ? new Date(Math.max(...times)) : null;
};

/**
 * When a task landed a fix again after a revert: the last merge since of another pull request than the reverted one, once every pull request of the task ended.
 * Null when it did not. A merge in the same moment as the revert, or at no known time, does not count: nothing shows that it came after, and a pattern left with the team is looked at, while one wrongly taken as fixed is not.
 */
export const landedAgainAt = (
  pullRequests: readonly NamedFixPullRequest[],
  revert: { readonly at: Date; readonly fix: PullRequestUrl | null },
): Date | null =>
  allEnded(pullRequests)
    ? lastMergedAt(
        pullRequests.filter(
          (each) =>
            revert.fix?.equals(each.url) !== true &&
            each.mergedAt != null &&
            each.mergedAt.getTime() > revert.at.getTime(),
        ),
      )
    : null;
