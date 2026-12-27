import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  latestShownPerRepository,
  newestFirst,
  type ShownStack,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';

const shownOf = (stack: ChangeStack): ShownStack => ({
  id: stack.id.value,
  startedAt: stack.startedAt,
  repository: stack.repository,
  state: stack.state,
  failure: stack.failure,
});

/**
 * The held stacks people look at once a task's work settles: the newest of each repository. An older one was
 * superseded before anyone saw it, so it stays held until someone opens it.
 */
export const settledStacks = (
  taskStacks: readonly ChangeStack[],
): ChangeStack[] =>
  latestShownPerRepository(taskStacks, shownOf).filter((each) => each.held);

/** The held stacks that show the same change as `ready`, so they take its layers without a session. */
export const heldTwinsOf = (
  ready: ChangeStack,
  taskStacks: readonly ChangeStack[],
): ChangeStack[] =>
  ready.state === 'ready' && !ready.redrafting
    ? taskStacks.filter((each) => each.held && each.sameChangeAs(ready))
    : [];

/** The newest ready stack that shows the same change as `stack`, whose layers it can take instead of being drafted. */
export const readyTwinOf = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
): ChangeStack | null =>
  newestFirst(
    taskStacks.filter(
      (each) =>
        each.state === 'ready' && !each.redrafting && stack.sameChangeAs(each),
    ),
    shownOf,
  )[0] ?? null;

/** Whether a newer stack of its task and repository came after it, so nobody looks at its layers by default. */
export const supersededIn = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
): boolean =>
  latestShownPerRepository(taskStacks, shownOf).some(
    (latest) =>
      RepositoryName.same(latest.repository, stack.repository) &&
      !latest.id.equals(stack.id),
  );
