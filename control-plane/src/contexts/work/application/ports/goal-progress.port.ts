import type { GoalStanding } from '@work/domain/aggregates/goal.aggregate';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

export const GOAL_PROGRESS = Symbol('GOAL_PROGRESS');

interface GoalTaskRecord {
  readonly id: string;
  readonly title: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly finishedAt: Date | null;
  readonly createdAt: Date;
  readonly blockedBy: readonly string[];
}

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
});

export interface GoalProgressPort {
  of(goalId: GoalId): Promise<GoalProgress>;

  // By the id of the goal.
  ofEach(goalIds: readonly GoalId[]): Promise<ReadonlyMap<string, GoalWork>>;
}
