import type { GoalTaskFacts } from '@work/domain/services/goal-task-standing';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

export const GOAL_PROGRESS = Symbol('GOAL_PROGRESS');

export interface GoalTaskRecord extends GoalTaskFacts {
  readonly id: string;
  readonly title: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly createdAt: Date;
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

export interface GoalProgressPort {
  of(goalId: GoalId): Promise<GoalProgress>;

  // By the id of the goal.
  ofEach(goalIds: readonly GoalId[]): Promise<ReadonlyMap<string, GoalWork>>;
}
