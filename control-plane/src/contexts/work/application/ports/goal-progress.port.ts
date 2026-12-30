import type { GoalStanding } from '@work/domain/aggregates/goal.aggregate';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

export const GOAL_PROGRESS = Symbol('GOAL_PROGRESS');

export interface GoalTaskRecord {
  readonly id: string;
  readonly title: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly finishedAt: Date | null;
  readonly createdAt: Date;
  readonly blockedBy: readonly string[];
  // Whether it is at Completed, where the tasks that wait for it start.
  readonly completed: boolean;
  readonly openPullRequests: readonly string[];
}

export const GOAL_TASK_STATES = [
  'waits',
  'open',
  'finished',
  'completed',
] as const;

export type GoalTaskState = (typeof GOAL_TASK_STATES)[number];

// Finished means that its agents are done. A person still merges its pull requests.
export const goalTaskState = (task: GoalTaskRecord): GoalTaskState => {
  if (task.completed) {
    return 'completed';
  }

  if (task.finishedAt) {
    return 'finished';
  }

  return task.blockedBy.length > 0 ? 'waits' : 'open';
};

// What a goal did so far.
export interface GoalWork {
  // Oldest first.
  readonly tasks: readonly GoalTaskRecord[];
  // What the ended runs of its tasks cost, in US dollars. Also those of tasks that somebody deleted.
  readonly spentDollars: number;
  // Runs that ended without a known price in US dollars.
  readonly unpricedRuns: number;
}

export interface GoalProgress extends GoalWork {
  // Tasks that it started a moment ago, which are no tasks yet.
  readonly starting: number;
}

export const standingOf = ({
  tasks,
  starting,
  spentDollars,
}: GoalProgress): GoalStanding => ({
  spentDollars,
  openTasks: tasks.filter((each) => each.finishedAt === null).length + starting,
  awaitingMerge: tasks.filter(
    (each) =>
      goalTaskState(each) === 'finished' && each.openPullRequests.length > 0,
  ).length,
});

export interface GoalProgressPort {
  of(goalId: GoalId): Promise<GoalProgress>;

  // By the id of the goal.
  ofEach(goalIds: readonly GoalId[]): Promise<ReadonlyMap<string, GoalWork>>;
}
