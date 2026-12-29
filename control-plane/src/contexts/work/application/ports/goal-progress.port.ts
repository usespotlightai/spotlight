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

export interface GoalProgress {
  // Oldest first.
  readonly tasks: readonly GoalTaskRecord[];
  // What the ended runs of its tasks cost, in US dollars. Also those of tasks that somebody deleted.
  readonly spentDollars: number;
  // Runs that ended without a known price in US dollars.
  readonly unpricedRuns: number;
  // Tasks that it started a moment ago, which are no tasks yet.
  readonly starting: number;
}

export interface GoalProgressPort {
  of(goalId: GoalId): Promise<GoalProgress>;
}
