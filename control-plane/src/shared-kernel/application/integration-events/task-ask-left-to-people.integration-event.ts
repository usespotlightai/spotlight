export const TASK_ASK_LEFT_TO_PEOPLE = 'work.task-ask-left-to-people.v1';

/** Its agent had a task's question first and did not answer it, so it reaches people now. */
export type TaskAskLeftToPeopleIntegrationEvent = {
  readonly kind: typeof TASK_ASK_LEFT_TO_PEOPLE;
  readonly taskId: string;
  readonly workspaceId: string;
  readonly at: string;
  /** When the task asked it. Absent on events recorded before it was added. */
  readonly askedAt?: string;
  /** Why its agent no longer has it. Absent when nobody knows, and on events recorded before it was added. */
  readonly because?:
    | 'passed-on'
    | 'too-late'
    | 'run-failed'
    | 'said-nothing'
    | 'paused'
    | 'at-ceiling'
    | 'agent-gone'
    | 'stopped'
    | 'needs-a-person'
    | 'may-not-answer';
};
