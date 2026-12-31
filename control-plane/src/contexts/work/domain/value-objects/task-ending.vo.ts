import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const TASK_ENDING_STATES = ['completed', 'failed', 'deleted'] as const;

export type TaskEndingState = (typeof TASK_ENDING_STATES)[number];

// How a task ended, as the chat that proposed it hears it. The title is kept here because a deleted task has none to read.
export class TaskEnding {
  private constructor(
    readonly task: TaskId,
    readonly title: TaskTitle,
    readonly state: TaskEndingState,
    readonly pullRequests: readonly PullRequestUrl[],
    readonly reason: string | null,
    // The station where it failed.
    readonly station: StationName | null,
    // The person who completed or deleted it by hand.
    readonly by: UserId | null,
    // Text from outside led to the task, and nobody handed it to an agent since. The title and the reason can repeat that text.
    readonly fromOutside: boolean,
  ) {}

  static of(input: {
    task: TaskId;
    title: TaskTitle;
    state: TaskEndingState;
    pullRequests: readonly PullRequestUrl[];
    reason?: string | null;
    station?: StationName | null;
    by?: UserId | null;
    // Absent on endings from before it was kept.
    fromOutside?: boolean;
  }): TaskEnding {
    if (
      input.state !== 'failed' &&
      (nonEmpty(input.reason) || (input.station ?? null) !== null)
    ) {
      throw new InconsistentStateError(
        'task ending',
        `has a reason or a station of failure, but the task ${input.state === 'completed' ? 'is completed' : 'was deleted'}`,
      );
    }

    return new TaskEnding(
      input.task,
      input.title,
      input.state,
      input.pullRequests,
      nonEmpty(input.reason) ? input.reason : null,
      input.station ?? null,
      input.by ?? null,
      input.fromOutside ?? false,
    );
  }

  equals(other: TaskEnding): boolean {
    return (
      this.task.equals(other.task) &&
      this.title.equals(other.title) &&
      this.state === other.state &&
      this.reason === other.reason &&
      this.pullRequests.length === other.pullRequests.length &&
      this.pullRequests.every((each) =>
        other.pullRequests.some((same) => same.equals(each)),
      )
    );
  }
}
