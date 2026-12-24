/** A pull request of the task a pattern was filed to. mergedAt: when it merged, when that is known. */
export interface FixPullRequest {
  readonly merged: boolean;
  readonly closed: boolean;
  readonly mergedAt?: Date | null;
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
