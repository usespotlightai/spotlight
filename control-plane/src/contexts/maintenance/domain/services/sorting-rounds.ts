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

/** The grouping when a round found nothing to sort: it looks again at once if a correction came meanwhile, and ends otherwise. */
export const afterNothingToSort = (
  grouping: TaskGrouping,
  left: number,
  now: Date,
): TaskGrouping => (left > 0 ? grouping.heldUntil(now) : grouping.grouped());

/** The grouping once a session sorted some corrections: it goes on in a new round for those that are still open. */
export const afterSorting = (
  grouping: TaskGrouping,
  { sorted, left }: { readonly sorted: number; readonly left: number },
  charge: SessionCharge,
): TaskGrouping =>
  left > 0 ? grouping.groupedInPart(sorted, charge) : grouping.grouped(charge);
