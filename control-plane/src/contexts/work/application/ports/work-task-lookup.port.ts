import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORK_TASK_LOOKUP = Symbol('WORK_TASK_LOOKUP');

export interface TaskNoteView {
  readonly position: number;
  readonly by: 'person' | 'world';
  readonly author: string | null;
  readonly text: string;
}

export interface TaskLookup {
  readonly id: TaskId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId | null;
  readonly pullRequests: readonly PullRequestUrl[];
  readonly openPullRequests: readonly PullRequestUrl[];
  readonly reviewedPullRequest: PullRequestUrl | null;
  readonly fromOutside: boolean;
  readonly currentRunId: RunId | null;
  /** Whether a run works on it, from its assignment until the task moves on or waits for a person. */
  readonly working: boolean;
}

export interface AwaitedSuggestion {
  readonly suggest: string;
  readonly note: string;
}

export interface WorkTaskLookupPort {
  task(taskId: TaskId): Promise<TaskLookup | null>;

  taskWithPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<TaskLookup | null>;

  notesOf(taskId: TaskId): Promise<readonly TaskNoteView[] | null>;

  // What the agent suggested when it put the task to a person, while the task still waits for them.
  awaitedSuggestion(taskId: TaskId): Promise<AwaitedSuggestion | null>;
}
