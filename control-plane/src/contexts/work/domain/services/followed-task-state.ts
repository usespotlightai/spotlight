export type FollowedTaskState =
  | 'on-hold'
  | 'asks-you'
  | 'waits-for-approval'
  | 'waits-for-connection'
  | 'asks-people'
  | 'not-started'
  | 'waits-for-tasks'
  | 'works'
  | 'idle';

export interface FollowedTaskFacts {
  readonly onHold: boolean;
  readonly asksItsAgent: boolean;
  // Null when it waits for nobody.
  readonly ask: 'approval' | 'connection' | 'question' | null;
  readonly runNotStarted: boolean;
  readonly blocked: boolean;
  readonly running: boolean;
}

const ASKED = {
  approval: 'waits-for-approval',
  connection: 'waits-for-connection',
  question: 'asks-people',
} as const;

// What an open task does now, or what it waits for first, for the agent that looks after it.
export const followedTaskState = (
  task: FollowedTaskFacts,
): FollowedTaskState => {
  if (task.onHold) {
    return 'on-hold';
  }

  if (task.asksItsAgent) {
    return 'asks-you';
  }

  if (task.ask) {
    return ASKED[task.ask];
  }

  if (task.running) {
    return 'works';
  }

  if (task.blocked) {
    return 'waits-for-tasks';
  }

  return task.runNotStarted ? 'not-started' : 'idle';
};
