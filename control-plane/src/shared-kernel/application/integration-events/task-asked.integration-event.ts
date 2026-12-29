export const TASK_ASKED = 'work.task-asked.v1';

export type TaskAskedIntegrationEvent = {
  readonly kind: typeof TASK_ASKED;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly stationId: string;
  readonly at: string;
  readonly runId: string | null;
  readonly driver: 'line' | 'person';
  readonly runAsked: boolean;
  /** Whether an agent of the team has it before people. Absent on events recorded before it was added. */
  readonly agentFirst?: boolean;
};
