import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import {
  newestFirst,
  newestPerRepository,
  shownStackOf,
} from '@change-review/domain/services/shown-stacks';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { MAX_WAIT_MS } from '@shared-kernel/domain/value-objects/pending-job.vo';

/**
 * The held stacks people look at once a task's work settles: the newest of each repository. An older one was
 * superseded before anyone saw it, so it stays held until someone opens it.
 */
export const settledStacks = (
  taskStacks: readonly ChangeStack[],
): ChangeStack[] =>
  newestPerRepository(taskStacks, shownStackOf).filter((each) => each.held);

/**
 * The held stacks to release once `ready` is, as they show the same change and take its layers without a session. None
 * after a person asked for `ready`: a released stack may still be drafted, when the layers break the rules for its code,
 * or mended. It takes the layers once it is wanted for a reason of its own.
 */
export const heldTwinsOf = (
  ready: ChangeStack,
  taskStacks: readonly ChangeStack[],
): ChangeStack[] =>
  ready.state === 'ready' && !ready.redrafting && ready.mayLeadToSessions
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

/** How long a stack that no session drafted yet lets a session draft another one of the same change. */
export const TWIN_DRAFT_MS = 30 * 60 * 1000;

/**
 * Whether `other` is drafted before `stack`: a session drafts it by now, it pauses between two sessions that mend it, or
 * it waits for its first draft after fewer tries.
 */
const goesFirst = (
  other: ChangeStack,
  stack: ChangeStack,
  now: Date,
): boolean => {
  const { attempts } = stack.job;
  // After a draft that failed it waits for as long as a session may take, or its tries are gone before the layers come.
  const waitMs = attempts > 1 ? MAX_WAIT_MS : TWIN_DRAFT_MS;

  return other.draftedSince
    ? now.getTime() - other.draftedSince.getTime() < waitMs &&
        // Taken up at the same time, the one after more tries lets the other go first.
        !(other.asksForDraft && other.job.attempts > attempts)
    : // It keeps its layers even if nothing mends them, so they come once its tries are over.
      (other.redrafting && attempts > 1) ||
        (other.awaitsDraft && other.job.attempts + 1 < attempts);
};

/** Whether `stack` follows one of the same change. It takes the layers of that one at once, even while it is mended. */
const followsTwin = (
  stack: ChangeStack,
  twins: readonly ChangeStack[],
): boolean => twins.some((each) => stack.previous?.equals(each.id));

/** Whether `stack` lets another stack of the same change be drafted first, whose layers it may then take. */
export const awaitsTwin = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
  now: Date,
): boolean => {
  const twins = taskStacks.filter((each) => stack.sameChangeAs(each));

  return (
    !readyTwinOf(stack, twins) &&
    !followsTwin(stack, twins) &&
    twins.some((each) => goesFirst(each, stack, now))
  );
};

/** What a stack waits for before a session is asked for: the draft of another one, or its next try after one that failed. */
export type DraftRest =
  | { readonly reason: 'shared-draft' }
  | { readonly reason: 'next-try'; readonly until: Date };

/**
 * Why `stack` rests, null when it does not. One that was never tried only rests to let another go first. After a failed
 * draft it rests for either reason, so it is told by what the server that takes it up then would decide.
 */
export const draftRestOf = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
  now: Date,
): DraftRest | null => {
  const until = stack.restsUntil(now);

  if (!until) {
    return null;
  }

  return stack.job.attempts === 0 ||
    awaitsTwin(stack.leaseJob(until), taskStacks, until)
    ? { reason: 'shared-draft' }
    : { reason: 'next-try', until };
};

/** Whether a newer stack of its task and repository came after it, so nobody looks at its layers by default. */
export const supersededIn = (
  stack: ChangeStack,
  taskStacks: readonly ChangeStack[],
): boolean =>
  newestPerRepository(taskStacks, shownStackOf).some(
    (latest) =>
      RepositoryName.same(latest.repository, stack.repository) &&
      !latest.id.equals(stack.id),
  );
