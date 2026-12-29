import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { AgentRun } from '@work/application/ports/task-history.port';

export const TASK_RUN_OUTPUTS = Symbol('TASK_RUN_OUTPUTS');

interface RunCheckoutHeads {
  readonly folder: string;
  readonly started: string | null;
  readonly ended: string;
}

// When a run opened a pull request or rewrote its title and description, and in which repository when it named one.
interface PullRequestWrite {
  readonly repository: string | null;
  readonly at: Date;
}

// What an agent run of a task left behind: the commit each checkout started from and ended at, the files it changed, by their path in the working copy, and its writes of the pull request's text.
export interface TaskRunOutput extends AgentRun {
  readonly heads: readonly RunCheckoutHeads[];
  readonly changed: readonly string[];
  readonly pullRequestWrites: readonly PullRequestWrite[];
}

// A run whose station is deleted names the line it was ordered with, and none once that line is deleted too.
export interface TaskRunOutputsPort {
  // The agent runs of the task, the first ordered first.
  ofTask(taskId: TaskId): Promise<TaskRunOutput[]>;

  // The last agent run of the task ordered before then.
  runBefore(taskId: TaskId, at: Date): Promise<AgentRun | null>;
}
