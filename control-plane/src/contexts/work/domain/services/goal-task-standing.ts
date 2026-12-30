import type { GoalStanding } from '@work/domain/aggregates/goal.aggregate';

export const GOAL_TASK_STATES = [
  'waits',
  'open',
  'finished',
  'completed',
] as const;

export type GoalTaskState = (typeof GOAL_TASK_STATES)[number];

export interface GoalTaskFacts {
  readonly finishedAt: Date | null;
  readonly blockedBy: readonly string[];
  // Whether it is at Completed, where the tasks that wait for it start.
  readonly completed: boolean;
  readonly openPullRequests: readonly string[];
}

// Finished means that its agents are done. A person still merges its pull requests.
export const goalTaskState = (task: GoalTaskFacts): GoalTaskState => {
  if (task.completed) {
    return 'completed';
  }

  if (task.finishedAt) {
    return 'finished';
  }

  return task.blockedBy.length > 0 ? 'waits' : 'open';
};

export const goalStandingOf = ({
  tasks,
  starting,
  spentDollars,
}: {
  readonly tasks: readonly GoalTaskFacts[];
  // Tasks that it started a moment ago, which are no tasks yet.
  readonly starting: number;
  readonly spentDollars: number;
}): GoalStanding => ({
  spentDollars,
  openTasks: tasks.filter((each) => each.finishedAt === null).length + starting,
  awaitingMerge: tasks.filter(
    (each) =>
      goalTaskState(each) === 'finished' && each.openPullRequests.length > 0,
  ).length,
});
