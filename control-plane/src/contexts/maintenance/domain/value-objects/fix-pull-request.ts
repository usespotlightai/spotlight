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
  /** When a person dismissed the task. */
  readonly dismissals: readonly Date[];
}

/** Whether a task has pull requests, and each of them merged or closed. */
export const allEnded = (pullRequests: readonly FixPullRequest[]): boolean =>
  pullRequests.length > 0 &&
  pullRequests.every((each) => each.merged || each.closed);

/** Whether a person dismissed the task in that time, its first and last moment included. */
export const dismissedBetween = (
  task: FixTask,
  from: Date,
  to: Date,
): boolean =>
  task.dismissals.some(
    (each) =>
      each.getTime() >= from.getTime() && each.getTime() <= to.getTime(),
  );

/** When the last of the pull requests merged: the fix is whole from then, however late Spotlight hears of it. Null when none merged, or when nothing says when. */
export const lastMergedAt = (
  pullRequests: readonly FixPullRequest[],
): Date | null => {
  const times = pullRequests.flatMap((each) =>
    each.merged && each.mergedAt ? [each.mergedAt.getTime()] : [],
  );

  return times.length > 0 ? new Date(Math.max(...times)) : null;
};

interface RevertedFix {
  readonly madeAt: Date | null;
  readonly fix: PullRequestUrl | null;
}

/**
 * When a task landed a fix again after a revert: the last merge since of another pull request than the reverted one, once every pull request of the task ended.
 * Null when it did not. A merge in the same moment as the revert, or when either time is not known, does not count: nothing shows that it came after, and a pattern left with the team is looked at, while one wrongly taken as fixed is not.
 * Null too when a person dismissed the task after the revert and no later than that merge: they decided about the fix, whatever merges after.
 */
export const landedAgainAt = (
  task: FixTask,
  revert: RevertedFix,
): Date | null => {
  const { madeAt, fix } = revert;

  if (madeAt === null || !allEnded(task.pullRequests)) {
    return null;
  }

  const landedAt = lastMergedAt(
    task.pullRequests.filter(
      (each) =>
        fix?.equals(each.url) !== true &&
        (each.mergedAt?.getTime() ?? 0) > madeAt.getTime(),
    ),
  );

  return landedAt === null || dismissedBetween(task, madeAt, landedAt)
    ? null
    : landedAt;
};

/** Whether a person dismissed the task after a revert and before it merged the fix that a later revert undid: the pattern had stayed with the team since. */
export const leftSinceRevert = (
  task: FixTask,
  revert: RevertedFix,
  later: RevertedFix,
): boolean => {
  const until =
    task.pullRequests.find((each) => later.fix?.equals(each.url))?.mergedAt ??
    later.madeAt;

  return (
    revert.madeAt !== null &&
    until !== null &&
    dismissedBetween(task, revert.madeAt, until)
  );
};
