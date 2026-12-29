import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeOutsideTaskError } from '@change-review/domain/exceptions/change-outside-task.error';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { sameRepositoryName } from '@shared-kernel/domain/services/repository-names';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface CheckedOutCommit {
  /** The folder of the checkout, which is the name of its repository. */
  readonly folder: string;
  /** None where it is no commit GitHub names. */
  readonly commit: CommitSha | null;
}

/** The commits of the latest turn of a run: each turn starts and ends at its own. */
export interface TurnCommits {
  readonly startedAt: Date | null;
  readonly started: readonly CheckedOutCommit[];
  readonly ended: readonly CheckedOutCommit[];
}

const commitIn = (
  repository: string | null,
  checkouts: readonly CheckedOutCommit[],
): CommitSha | null => {
  if (repository === null) {
    return checkouts.length === 1 ? (checkouts[0]?.commit ?? null) : null;
  }

  return (
    checkouts.find((each) => sameRepositoryName(each.folder, repository))
      ?.commit ?? null
  );
};

export const assertChangeOfTask = (
  stack: ChangeStack | null,
  on: { readonly taskId: TaskId; readonly repository: RepositoryName | null },
): ChangeStack => {
  if (
    !stack?.taskId?.equals(on.taskId) ||
    (on.repository &&
      stack.repository &&
      !RepositoryName.same(stack.repository, on.repository))
  ) {
    throw new ChangeOutsideTaskError();
  }

  return stack;
};

/** The commit a change stack of a run shows. A stack of an earlier turn shows a commit that is no longer known. */
export const commitShownBy = (
  stack: ChangeStack,
  turn: TurnCommits | null,
): CommitSha | null => {
  if (stack.origin.kind === 'push') {
    return stack.origin.head;
  }

  return turn?.startedAt && stack.startedAt >= turn.startedAt
    ? commitIn(stack.repository?.value ?? null, turn.ended)
    : null;
};

export const commitReviewedIn = (
  turn: TurnCommits | null,
  pullRequest: PullRequestUrl | null,
): CommitSha | null => {
  const repository = pullRequest?.repository;

  return turn && repository ? commitIn(repository.name, turn.started) : null;
};
