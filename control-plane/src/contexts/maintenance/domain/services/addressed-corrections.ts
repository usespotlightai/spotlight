import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/** A task that merged a pull request, at the time it first merged one. */
export interface MergedTask {
  readonly taskId: TaskId;
  readonly mergedAt: Date;
}

/** A pull request of a task that merged. */
export interface MergedPullRequest extends MergedTask {
  readonly url: string;
}

/** A pattern whose corrections were possibly fixed in place: the pull request that fixed them, and the tasks that merged since without the mistake. */
export interface AddressedCorrections {
  readonly corrections: number;
  readonly pullRequest: string;
  readonly tasksSince: number;
}

/**
 * The other tasks that must merge at the pattern's stations after the fix, with no new correction, before the pattern counts as possibly addressed.
 * 3 is the evidence the line asks for elsewhere: a pattern from corrections surfaces at 3 corrections, and most usage detectors need 3 tasks.
 * Three clean tasks are the same bar in the other direction: enough chances to repeat the mistake that its absence says something.
 */
export const ADDRESSED_AFTER_TASKS = 3;

const PROPOSES_FILING: ReadonlySet<Pattern['state']> = new Set([
  'watching',
  'surfaced',
]);

const taskOf = (pattern: Pattern): TaskId | null => {
  const first = firstOf(pattern.members);

  return first &&
    pattern.members.every((each) => each.taskId.equals(first.taskId))
    ? first.taskId
    : null;
};

/**
 * Whether merged pull requests can possibly address the pattern: it comes from corrections, still proposes filing, and all its corrections are on one task.
 * Corrections on two or more tasks never count: tasks that made the same mistake on their own are the strongest sign of a cause in the code or the config.
 */
export const mayBeAddressed = (pattern: Pattern): boolean =>
  pattern.evidence.source === 'corrections' &&
  PROPOSES_FILING.has(pattern.state) &&
  taskOf(pattern) !== null;

/**
 * A pattern is possibly addressed when all its corrections are on one task, a pull request of that task merged after the last of them,
 * and at least ADDRESSED_AFTER_TASKS other tasks merged at the pattern's stations after that, while no correction joined the pattern.
 * A merge after a correction alone shows nothing: that is how most corrections end. The tasks since only show that no one corrected the mistake again, which is weak where few pull requests get a person's review, so the pattern is only possibly addressed.
 * `merged` holds the merges of the corrected task; `mergedSince` the merges of tasks that ran at the pattern's stations.
 */
/** The first pull request of the pattern's corrected task that merged after its last correction, or null. */
export const fixingMergeOf = (
  pattern: Pattern,
  merged: readonly MergedPullRequest[],
): MergedPullRequest | null => {
  const taskId = taskOf(pattern);

  if (!mayBeAddressed(pattern) || taskId === null) {
    return null;
  }

  const lastCorrection = Math.max(
    ...pattern.members.map((each) => each.at.getTime()),
  );

  return (
    firstOf(
      merged
        .filter(
          (each) =>
            each.taskId.equals(taskId) &&
            each.mergedAt.getTime() > lastCorrection,
        )
        .sort((a, b) => a.mergedAt.getTime() - b.mergedAt.getTime()),
    ) ?? null
  );
};

export const addressedCorrectionsOf = (
  pattern: Pattern,
  merged: readonly MergedPullRequest[],
  mergedSince: readonly MergedTask[],
): AddressedCorrections | null => {
  const taskId = taskOf(pattern);
  const fix = fixingMergeOf(pattern, merged);

  if (!fix || taskId === null) {
    return null;
  }

  const tasksSince = new Set(
    mergedSince
      .filter(
        (each) =>
          !each.taskId.equals(taskId) &&
          each.mergedAt.getTime() > fix.mergedAt.getTime(),
      )
      .map((each) => each.taskId.value),
  ).size;

  return tasksSince >= ADDRESSED_AFTER_TASKS
    ? {
        corrections: pattern.members.length,
        pullRequest: fix.url,
        tasksSince,
      }
    : null;
};
