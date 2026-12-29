export const TASK_AGENT_ANSWER_CORRECTED =
  'work.task-agent-answer-corrected.v1';

/** A person corrected what an agent answered to a task's question. */
export type TaskAgentAnswerCorrectedIntegrationEvent = {
  readonly kind: typeof TASK_AGENT_ANSWER_CORRECTED;
  readonly taskId: string;
  readonly workspaceId: string;
  /** When the task asked it. */
  readonly askedAt: string;
  readonly at: string;
};
