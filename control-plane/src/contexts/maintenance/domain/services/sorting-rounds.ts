import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { SessionCharge } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';

/**
 * Which of the corrections open when a session answered are sorted by its answer. Those it says nothing of wait for the next round, as one that came while the session ran.
 * An answer that names none sorts them all, as no pattern: so each round closes at least one correction, and the rounds end.
 */
export const sortedByAnswer = (
  open: readonly Correction[],
  named: ReadonlySet<string>,
): readonly Correction[] => {
  const answered = open.filter((each) => named.has(each.id.value));

  return answered.length > 0 ? answered : open;
};

interface EndingTask {
  readonly finishedAt: Date | null;
  readonly pullRequests: readonly unknown[];
}

/** Whether the task is finished and has no pull request that decides it once it closes. */
export const finishedByItself = (task: EndingTask): boolean =>
  task.finishedAt !== null && task.pullRequests.length === 0;

/** Whether the corrections of a task that nobody decided are sorted because it finished: only those made before its end start that. */
export const sortedAtItsEnd = (
  task: EndingTask,
  open: readonly Pick<Correction, 'at'>[],
): boolean => {
  const { finishedAt } = task;

  return (
    finishedAt !== null &&
    finishedByItself(task) &&
    open.some((each) => each.at.getTime() <= finishedAt.getTime())
  );
};

/** The grouping once one more correction is open. A task that only finished has one paid session, so the correction waits until the task is decided. */
export const afterOneMoreOpen = (grouping: TaskGrouping): TaskGrouping =>
  grouping.isDecided ? grouping.decidedAgain() : grouping;

/** The grouping when a round found nothing to sort: it looks again at once if a correction came meanwhile, and ends otherwise. One that began as the task finished is forgotten if no session was paid for it: null. */
export const afterNothingToSort = (
  grouping: TaskGrouping,
  { left, paid }: { readonly left: number; readonly paid: boolean },
  now: Date,
): TaskGrouping | null => {
  if (left > 0) {
    return grouping.heldUntil(now);
  }

  return grouping.isDecided || paid || grouping.round > 1
    ? grouping.grouped()
    : null;
};

/**
 * The grouping before a session is asked: as it is when it may go on.
 * One that began as the task finished has one round: a later one, which a server from before that rule can start during a deploy, ends without a session. One whose task was reopened or got a pull request before its session was paid for is forgotten: null. It is then sorted once the task is decided, or finishes again.
 */
export const beforeItsSession = (
  grouping: TaskGrouping,
  task: EndingTask,
  paid: boolean,
): TaskGrouping | null => {
  if (grouping.isDecided || paid) {
    return grouping;
  }

  if (grouping.round > 1) {
    return grouping.grouped();
  }

  return finishedByItself(task) ? grouping : null;
};

/** The grouping once a session sorted some corrections: it goes on in a new round for those that are still open, if the task was decided. */
export const afterSorting = (
  grouping: TaskGrouping,
  { sorted, left }: { readonly sorted: number; readonly left: number },
  charge: SessionCharge,
): TaskGrouping =>
  left > 0 && grouping.isDecided
    ? grouping.groupedInPart(sorted, charge)
    : grouping.grouped(charge);
