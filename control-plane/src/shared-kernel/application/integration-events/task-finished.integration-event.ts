export const TASK_FINISHED = 'work.task-finished.v1';

export type TaskFinishedIntegrationEvent = {
  readonly kind: typeof TASK_FINISHED;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
  readonly at: string;
};
