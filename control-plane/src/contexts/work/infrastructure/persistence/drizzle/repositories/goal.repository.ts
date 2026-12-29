import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import { GoalVersionConflictError } from '@work/domain/exceptions/goal-version-conflict.error';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalRowMapper } from '@work/infrastructure/persistence/drizzle/mappers/goal.mapper';
import {
  goal,
  goalTask,
} from '@work/infrastructure/persistence/drizzle/schemas/goal.schema';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleGoalRepository implements GoalRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Goal): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db.insert(goal).values({
        id: added.id.value,
        workspaceId: added.workspaceId.value,
        teamId: added.teamId.value,
        agentId: added.agent.value,
        chatId: added.chatId.value,
        proposedByRunId: added.proposedBy.value,
        title: added.title.value,
        proposedAt: added.proposedAt,
        version: added.version,
        ...GoalRowMapper.changing(added),
      });
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: Goal): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(goal)
        .set({ ...GoalRowMapper.changing(saved), version: saved.version + 1 })
        .where(
          and(eq(goal.id, saved.id.value), eq(goal.version, saved.version)),
        )
        .returning({ id: goal.id });

      if (written.length === 0) {
        throw new GoalVersionConflictError(saved.id.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async find(id: GoalId): Promise<Goal | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(goal)
        .where(eq(goal.id, id.value))
        .limit(1),
    );

    return row ? GoalRowMapper.toDomain(row) : null;
  }

  async findUnchanging(id: GoalId): Promise<Goal | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(goal)
        .where(eq(goal.id, id.value))
        .for('update'),
    );

    return row ? GoalRowMapper.toDomain(row) : null;
  }

  async openOf(agent: AgentId): Promise<readonly Goal[]> {
    const rows = await this.context.db
      .select()
      .from(goal)
      .where(
        and(
          eq(goal.agentId, agent.value),
          inArray(goal.state, ['proposed', 'active']),
        ),
      )
      .orderBy(asc(goal.proposedAt), asc(goal.id));

    return rows.map((row) => GoalRowMapper.toDomain(row));
  }

  async ofTeam(team: TeamId): Promise<readonly Goal[]> {
    const rows = await this.context.db
      .select()
      .from(goal)
      .where(eq(goal.teamId, team.value))
      .orderBy(desc(goal.proposedAt), desc(goal.id));

    return rows.map((row) => GoalRowMapper.toDomain(row));
  }

  async ofTask(task: TaskId): Promise<Goal | null> {
    const found = firstOf(
      await this.context.db
        .select({ row: goal })
        .from(goalTask)
        .innerJoin(goal, eq(goal.id, goalTask.goalId))
        .where(eq(goalTask.taskId, task.value))
        .limit(1),
    );

    return found ? GoalRowMapper.toDomain(found.row) : null;
  }

  async noteTask(of: GoalId, task: TaskId): Promise<void> {
    await this.context.db
      .insert(goalTask)
      .select(
        this.context.db
          .select({
            goalId: goal.id,
            taskId: sql<string>`${task.value}`.as('task_id'),
          })
          .from(goal)
          .where(eq(goal.id, of.value)),
      )
      .onConflictDoNothing();
  }

  async ofAgent(agent: AgentId): Promise<readonly Goal[]> {
    const rows = await this.context.db
      .select()
      .from(goal)
      .where(eq(goal.agentId, agent.value));

    return rows.map((row) => GoalRowMapper.toDomain(row));
  }

  async remove(removed: Goal): Promise<void> {
    const gone = await this.context.db
      .delete(goal)
      .where(
        and(eq(goal.id, removed.id.value), eq(goal.version, removed.version)),
      )
      .returning({ id: goal.id });

    if (gone.length === 0) {
      throw new GoalVersionConflictError(removed.id.value);
    }
  }
}
