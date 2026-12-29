import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const LOOK_SKIPPED_REASONS = ['paused', 'at-ceiling'] as const;

export type LookSkippedReason = (typeof LOOK_SKIPPED_REASONS)[number];

interface UnseenTask {
  readonly id: TaskId;
  // Kept here because a deleted task has none to read.
  readonly title: TaskTitle;
}

/** The completed tasks that an agent did not look back at, because it could not start work. */
export class SkippedLook {
  private constructor(
    readonly because: LookSkippedReason,
    readonly tasks: readonly UnseenTask[],
  ) {}

  static of(
    because: LookSkippedReason,
    tasks: readonly UnseenTask[],
  ): SkippedLook {
    if (tasks.length === 0) {
      throw new InconsistentStateError('skipped look', 'names no task');
    }

    return new SkippedLook(because, tasks);
  }

  get subject(): string {
    return this.tasks.map((each) => each.title.value).join(', ');
  }

  /** What is left of it without tasks that are known already. Null when nothing is. */
  without(known: readonly UnseenTask[]): SkippedLook | null {
    const left = this.tasks.filter(
      (task) => !known.some((each) => each.id.equals(task.id)),
    );

    return left.length > 0 ? new SkippedLook(this.because, left) : null;
  }

  equals(other: SkippedLook): boolean {
    return (
      this.because === other.because &&
      this.tasks.length === other.tasks.length &&
      other.without(this.tasks) === null
    );
  }
}
