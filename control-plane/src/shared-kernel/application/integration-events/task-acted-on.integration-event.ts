export const TASK_ACTED_ON = 'work.task-acted-on.v1';

export type TaskActedOnIntegrationEvent = {
  readonly kind: typeof TASK_ACTED_ON;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
  readonly action: string;
  readonly by: string;
  readonly afterRunId: string | null;
  readonly at: string;
  readonly tool: string | null;
  readonly server: string | null;
  // Absent on events recorded before it was added.
  readonly notePosition?: number | null;
  /** When the task asked the question that an agent still had when this person acted. Absent on events recorded before it was added. */
  readonly tookQuestionOf?: string | null;
};
