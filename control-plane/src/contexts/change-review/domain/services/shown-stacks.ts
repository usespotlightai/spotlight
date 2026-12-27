import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackState } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import {
  isShownForTask,
  type StackFailure,
} from '@change-review/domain/value-objects/stack-progress.vo';

export interface StackStart {
  readonly id: string;
  readonly startedAt: Date;
}

export interface ShownStack extends StackStart {
  readonly repository: RepositoryName | null;
  readonly state: ChangeStackState;
  readonly failure: StackFailure | null;
}

export const shownStackOf = (stack: ChangeStack): ShownStack => ({
  id: stack.id.value,
  startedAt: stack.startedAt,
  repository: stack.repository,
  state: stack.state,
  failure: stack.failure,
});

export const newestFirst = <T>(
  stacks: readonly T[],
  startOf: (item: T) => StackStart,
): T[] =>
  [...stacks].sort((a, b) => {
    const one = startOf(a);
    const other = startOf(b);

    return (
      other.startedAt.getTime() - one.startedAt.getTime() ||
      other.id.localeCompare(one.id)
    );
  });

export const newestPerRepository = <T>(
  stacks: readonly T[],
  shownOf: (item: T) => ShownStack,
): T[] =>
  newestFirst(stacks, shownOf).reduce<T[]>(
    (newest, item) =>
      newest.some((each) =>
        RepositoryName.same(shownOf(each).repository, shownOf(item).repository),
      )
        ? newest
        : [...newest, item],
    [],
  );

export const latestShownPerRepository = <T>(
  stacks: readonly T[],
  shownOf: (item: T) => ShownStack,
): T[] =>
  newestPerRepository(
    stacks.filter((each) => isShownForTask(shownOf(each))),
    shownOf,
  );
