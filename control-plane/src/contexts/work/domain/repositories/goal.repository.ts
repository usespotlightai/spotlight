import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

export const GOAL_REPOSITORY = Symbol('GOAL_REPOSITORY');

export interface GoalRepository {
  add(goal: Goal): Promise<void>;

  save(goal: Goal): Promise<void>;

  find(id: GoalId): Promise<Goal | null>;

  // Those it still works on or waits for, oldest first.
  openOf(agent: AgentId): Promise<readonly Goal[]>;

  removeOfAgent(agent: AgentId): Promise<void>;

  removeOfTeam(team: TeamId): Promise<void>;
}
