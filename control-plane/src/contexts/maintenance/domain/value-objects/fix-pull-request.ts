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

interface RevertedFix {
  readonly madeAt: Date | null;
  readonly fix: PullRequestUrl | null;
}

/** The time a revert was made, or when that is not known the earliest it can have been: when the pull request it undid merged. Null when nothing says either. */
export const madeNoEarlierThan = (
  { madeAt, fix }: RevertedFix,
  pullRequests: readonly NamedFixPullRequest[],
): Date | null =>
  madeAt ??
  pullRequests.find((each) => fix?.equals(each.url))?.mergedAt ??
  null;

/**
 * What a task merged after a revert, whether or not it has another pull request open.
 * not-known: a pull request merged, and nothing says whether before or after the revert. That is no 'nothing': GitHub's pull requests are deleted half a year after they closed, or once the app is uninstalled, and the time of the revert goes with them.
 */
export type MergedSinceRevert =
  | { readonly kind: 'merged'; readonly first: Date; readonly last: Date }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'not-known' };

export const mergedSince = (
  task: FixTask,
  revert: RevertedFix,
): MergedSinceRevert => {
  const { madeAt, fix } = revert;
  const merged = task.pullRequests.filter((each) => each.merged);
  // The only one that merged is the one it undid.
  const others =
    fix === null && merged.length === 1
      ? []
      : merged.filter((each) => fix?.equals(each.url) !== true);
  const from = madeNoEarlierThan(revert, task.pullRequests)?.getTime() ?? null;
  const after = others.flatMap(({ mergedAt }) =>
    madeAt !== null && mergedAt && mergedAt.getTime() > madeAt.getTime()
      ? [mergedAt.getTime()]
      : [],
  );

  if (after.length > 0) {
    return {
      kind: 'merged',
      first: new Date(Math.min(...after)),
      last: new Date(Math.max(...after)),
    };
  }

  return others.some(
    ({ mergedAt }) => !mergedAt || from === null || mergedAt.getTime() > from,
  )
    ? { kind: 'not-known' }
    : { kind: 'nothing' };
};

/**
 * When a task landed a fix again after a revert: the last merge since of another pull request than the reverted one, once every pull request of the task ended.
 * Null when nothing shows that it did: a merge in the same moment as the revert, or when either time is not known, does not count, and neither does one while another pull request is open. So null does not say that the task merged nothing since: mergedSince does.
 */
export const landedAgainAt = (
  task: FixTask,
  revert: RevertedFix,
): Date | null => {
  const since = mergedSince(task, revert);

  return since.kind === 'merged' && allEnded(task.pullRequests)
    ? since.last
    : null;
};
