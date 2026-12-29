import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';

export const GOAL_REPOSITORY = Symbol('GOAL_REPOSITORY');

export interface GoalRepository {
  add(goal: Goal): Promise<void>;

  save(goal: Goal): Promise<void>;

  find(id: GoalId): Promise<Goal | null>;

  // Nobody else changes it, starts a task for it or finishes it until the transaction ends.
  findUnchanging(id: GoalId): Promise<Goal | null>;

  // Those it still works on or waits for, oldest first.
  openOf(agent: AgentId): Promise<readonly Goal[]>;

  // Newest first.
  ofTeam(team: TeamId): Promise<readonly Goal[]>;

  // The goal that a task was started for. Also of a task that somebody deleted.
  ofTask(task: TaskId): Promise<Goal | null>;

  // Safe to repeat. A goal that is gone notes nothing.
  noteTask(goal: GoalId, task: TaskId): Promise<void>;

  ofAgent(agent: AgentId): Promise<readonly Goal[]>;

  // Takes the note of its tasks with it.
  remove(goal: Goal): Promise<void>;
}
