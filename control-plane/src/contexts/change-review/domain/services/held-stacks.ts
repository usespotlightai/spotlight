import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  latestShownPerRepository,
  newestFirst,
  shownStackOf,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';

/**
 * The held stacks people look at once a task's work settles: the newest of each repository. An older one was
 * superseded before anyone saw it, so it stays held until someone opens it.
 */
export const settledStacks = (
  taskStacks: readonly ChangeStack[],
): ChangeStack[] =>
  latestShownPerRepository(taskStacks, shownStackOf).filter(
    (each) => each.held,
  );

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
    shownStackOf,
  )[0] ?? null;

/** How long a stack lets a session draft another stack of the same change before it asks for its own. */
export const TWIN_DRAFT_MS = 30 * 60 * 1000;

/** Whether `other` is drafted before `stack`: a session drafts it by now, or it waits for one after fewer tries. */
const goesFirst = (
  other: ChangeStack,
  stack: ChangeStack,
  now: Date,
): boolean =>
  other.draftedSince
    ? now.getTime() - other.draftedSince.getTime() < TWIN_DRAFT_MS &&
      // Taken up at the same time, the one after more tries lets the other go first.
      !(other.asksForDraft && other.job.attempts > stack.job.attempts)
    : other.awaitsDraft && other.job.attempts + 1 < stack.job.attempts;

/** Whether `stack` lets another stack of the same change be drafted first, whose layers it may then take. */
export const awaitsTwin = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
  now: Date,
): boolean => {
  const twins = taskStacks.filter((each) => stack.sameChangeAs(each));

  // It takes the layers of the stack it follows at once, redrafted or not.
  return (
    !readyTwinOf(stack, twins) &&
    !twins.some(
      (each) => each.state === 'ready' && stack.previous?.equals(each.id),
    ) &&
    twins.some((each) => goesFirst(each, stack, now))
  );
};

/** Whether a newer stack of its task and repository came after it, so nobody looks at its layers by default. */
export const supersededIn = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
): boolean =>
  latestShownPerRepository(taskStacks, shownStackOf).some(
    (latest) =>
      RepositoryName.same(latest.repository, stack.repository) &&
      !latest.id.equals(stack.id),
  );
