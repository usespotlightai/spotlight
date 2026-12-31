import type { FollowedTaskState } from '@work/domain/services/followed-task-state';

// What the agent that looks after a task reads of its state.
export const FOLLOWED_TASK_STATES: Readonly<Record<FollowedTaskState, string>> =
  {
    'on-hold': 'on hold until a person resumes it',
    'asks-you': 'waits for your answer',
    'waits-for-approval': 'waits until a person approves a tool call',
    'waits-for-connection': 'waits until a person connects a tool',
    'asks-people': 'waits for the answer of a person',
    'not-started': 'its run could not start',
    'waits-for-tasks': 'waits until other tasks are completed',
    works: 'has a run that works on it or waits for a runner',
    idle: 'no run works on it',
  };
