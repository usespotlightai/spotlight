import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const LOOK_SKIPPED_REASONS = ['paused', 'at-ceiling'] as const;

export type LookSkippedReason = (typeof LOOK_SKIPPED_REASONS)[number];

export interface UnseenTask {
  readonly id: TaskId;
  // Kept here because a deleted task has none to read.
  readonly title: TaskTitle;
}

/** The completed tasks that an agent did not look back at, because it could not start work. */
export class SkippedLook {
  private constructor(
    // The id the agents context knows the refused wake-up by.
    readonly reference: string,
    readonly because: LookSkippedReason,
    readonly tasks: readonly UnseenTask[],
  ) {}

  static of(input: {
    reference: string;
    because: LookSkippedReason;
    tasks: readonly UnseenTask[];
  }): SkippedLook {
    if (input.tasks.length === 0) {
      throw new InconsistentStateError('skipped look', 'names no task');
    }

    return new SkippedLook(input.reference, input.because, input.tasks);
  }

  get subject(): string {
    return this.tasks.map((each) => each.title.value).join(', ');
  }

  equals(other: SkippedLook): boolean {
    return this.reference === other.reference;
  }
}
