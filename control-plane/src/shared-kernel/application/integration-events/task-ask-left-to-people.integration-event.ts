export const TASK_ASK_LEFT_TO_PEOPLE = 'work.task-ask-left-to-people.v1';

/** Its agent had a task's question first and did not answer it, so it reaches people now. */
export type TaskAskLeftToPeopleIntegrationEvent = {
  readonly kind: typeof TASK_ASK_LEFT_TO_PEOPLE;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly at: string;
};
