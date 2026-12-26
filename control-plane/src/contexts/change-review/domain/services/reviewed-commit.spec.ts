import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeOutsideTaskError } from '@change-review/domain/exceptions/change-outside-task.error';
import {
  assertChangeOfTask,
  commitReviewedIn,
  commitShownBy,
  type TurnCommits,
} from '@change-review/domain/services/reviewed-commit';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const A = commitSha('a');
const B = commitSha('b');
const D = commitSha('d');

const TASK = TaskId.of('task_1');

const at = (hour: number) => new Date(Date.UTC(2026, 11, 26, hour));

const stackOf = (over: Partial<ChangeStack> = {}): ChangeStack =>
  partial<ChangeStack>({
    origin: StackOrigin.run(RunId.of('run_1')),
    taskId: TASK,
    repository: RepositoryName.of('web'),
    startedAt: at(10),
    ...over,
  });

const TURN: TurnCommits = {
  startedAt: at(9),
  started: [
    { folder: 'docs', commit: D },
    { folder: 'Web', commit: A },
  ],
  ended: [
    { folder: 'docs', commit: D },
    { folder: 'Web', commit: B },
  ],
};

describe('The commit a change shows', () => {
  it('is the commit that was pushed, for the stack of a push', () => {
    expect(
      commitShownBy(stackOf({ origin: StackOrigin.push(A, null) }), null),
    ).toBe(A);
  });

  it('is the commit the run left that repository at, for the stack of a run', () => {
    expect(commitShownBy(stackOf(), TURN)).toBe(B);
  });

  it('is unknown where the run named no commit, or none GitHub names', () => {
    expect(commitShownBy(stackOf(), null)).toBeNull();
    expect(commitShownBy(stackOf(), { ...TURN, ended: [] })).toBeNull();
    expect(
      commitShownBy(stackOf(), {
        ...TURN,
        ended: [{ folder: 'web', commit: null }],
      }),
    ).toBeNull();
  });

  it('is unknown for the stack of an earlier turn, as the run went on to another commit', () => {
    expect(commitShownBy(stackOf({ startedAt: at(8) }), TURN)).toBeNull();
    expect(commitShownBy(stackOf(), { ...TURN, startedAt: null })).toBeNull();
  });

  it('is the one checkout’s for a stack that names no repository, and unknown where there are several', () => {
    const unnamed = stackOf({ repository: null });

    expect(commitShownBy(unnamed, TURN)).toBeNull();
    expect(
      commitShownBy(unnamed, {
        ...TURN,
        ended: [{ folder: 'web', commit: B }],
      }),
    ).toBe(B);
  });
});

describe('The commit an agent reviewed', () => {
  it('is the one its run began on in the repository of the pull request', () => {
    const on = (url: string) => commitReviewedIn(TURN, PullRequestUrl.of(url));

    expect(on('https://github.com/acme/web/pull/7')).toBe(A);
    expect(on('https://github.com/acme/api/pull/7')).toBeNull();
    expect(commitReviewedIn(TURN, null)).toBeNull();
    expect(
      commitReviewedIn(
        null,
        PullRequestUrl.of('https://github.com/a/web/pull/7'),
      ),
    ).toBeNull();
  });
});

describe('The change a review covers', () => {
  const on = (repository: string | null = null) => ({
    taskId: TASK,
    repository: RepositoryName.optional(repository),
  });

  it('is one of the task, in the repository of the review', () => {
    const stack = stackOf();

    expect(assertChangeOfTask(stack, on())).toBe(stack);
    expect(assertChangeOfTask(stack, on('WEB'))).toBe(stack);
  });

  it('is refused where it is of another task, of none, of another repository, or gone', () => {
    for (const refused of [
      () => assertChangeOfTask(stackOf({ taskId: TaskId.of('task_2') }), on()),
      () => assertChangeOfTask(stackOf({ taskId: null }), on()),
      () => assertChangeOfTask(stackOf(), on('docs')),
      () => assertChangeOfTask(null, on()),
    ]) {
      expect(refused).toThrow(ChangeOutsideTaskError);
      expect(refused).toThrow(
        'This change isn’t part of this task. Reload the page and submit again.',
      );
    }
  });
});
