export const TASK_ANSWERED_BY_AGENT = 'work.task-answered-by-agent.v1';

/** An agent of the team answered a task's question. */
export type TaskAnsweredByAgentIntegrationEvent = {
  readonly kind: typeof TASK_ANSWERED_BY_AGENT;
  readonly taskId: string;
  readonly workspaceId: string;
  /** When the task asked it. */
  readonly askedAt: string;
  readonly at: string;
};
