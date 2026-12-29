export const TASK_QUESTION_TAKEN = 'work.task-question-taken.v1';

/** A person ended a task's question while an agent still had it: they answered or resolved it, or moved the task on. */
export type TaskQuestionTakenIntegrationEvent = {
  readonly kind: typeof TASK_QUESTION_TAKEN;
  readonly taskId: string;
  readonly workspaceId: string;
  /** When the task asked it. */
  readonly askedAt: string;
  readonly at: string;
};
