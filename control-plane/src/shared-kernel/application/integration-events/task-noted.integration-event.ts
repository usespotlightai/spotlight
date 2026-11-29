export const TASK_NOTED = 'work.task-noted.v1';

export type TaskNotedIntegrationEvent = {
  readonly kind: typeof TASK_NOTED;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly position: number;
  readonly noteKind: string;
};
