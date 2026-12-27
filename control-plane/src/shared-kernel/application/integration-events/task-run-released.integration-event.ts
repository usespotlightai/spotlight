export const TASK_RUN_RELEASED = 'work.task-run-released.v1';

export type TaskRunReleasedIntegrationEvent = {
  readonly kind: typeof TASK_RUN_RELEASED;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly runId: string;
};
