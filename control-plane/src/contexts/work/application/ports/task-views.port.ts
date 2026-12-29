import type { Task } from '@work/domain/aggregates/task.aggregate';

export interface TaskViewDto {
  readonly taskId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly title: string;
  readonly url: string;
  readonly line: string;
  readonly station: string;
  readonly stationKey: string;
  readonly marks: Readonly<Record<string, string>>;
  readonly repositories: readonly string[];
  readonly pullRequests: readonly string[];
  readonly runId: string | null;
}

export const TASK_VIEWS = Symbol('TASK_VIEWS');

export interface TaskViewsPort {
  /** The team its view would name, without the rest of the view. */
  teamOf(task: Task, runId: string | null): Promise<string | null>;

  of(taskId: string, runId: string | null): Promise<TaskViewDto | null>;

  ofNew(task: Task): Promise<TaskViewDto | null>;

  ofPullRequest(
    workspaceId: string,
    pullRequest: string,
  ): Promise<TaskViewDto | null>;
}
