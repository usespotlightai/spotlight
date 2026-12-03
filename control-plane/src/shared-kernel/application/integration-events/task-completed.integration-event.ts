export const TASK_COMPLETED = 'work.task-completed.v1';

export type TaskCompletedIntegrationEvent = {
  readonly kind: typeof TASK_COMPLETED;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
  readonly at: string;
};
