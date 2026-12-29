import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AgentAlreadyExistsError } from '@agents/domain/exceptions/agent-already-exists.error';
import { AgentNameTakenError } from '@agents/domain/exceptions/agent-name-taken.error';
import { AgentVersionConflictError } from '@agents/domain/exceptions/agent-version-conflict.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import { agent } from '@agents/infrastructure/persistence/drizzle/schemas/agent.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, type SQL, sql } from 'drizzle-orm';

const rehydrated = (row: typeof agent.$inferSelect): Agent =>
  Agent.rehydrate({
    id: AgentId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    key: AgentKey.of(row.key),
    name: AgentName.rehydrate(row.name),
    role: AgentRole.of(row.role),
    look: AgentLook.of(row),
    prompt: AgentPrompt.of(row.prompt),
    harness: nonEmpty(row.harness) ? HarnessId.of(row.harness) : null,
    model: nonEmpty(row.model) ? HarnessModel.of(row.model) : null,
    effort: row.effort && Effort.of(row.effort),
    repositories: row.repositories && row.repositories.map(Repository.of),
    tools: row.tools.map(ToolGrant.of),
    tasks: TaskPolicy.withDefaults({
      lines: row.taskLines.map(LineKey.of),
      file: row.taskFiling,
      maxOpen: row.maxOpenTasks,
    }),
    monthlyCeiling: MonthlyCeiling.of(row.monthlyCeiling),
    routines: row.routines.map((each) =>
      RoutineDefinition.of({
        ...each,
        trigger: RoutineTrigger.rehydrate(each.trigger),
      }),
    ),
    paused: row.paused,
    pausedAt: row.pausedAt,
    managedBy: row.managedBy,
    createdAt: row.createdAt,
    version: row.version,
  });

const settingsOf = (from: Agent) => ({
  name: from.name.value,
  role: from.role.value,
  shape: from.look.shape,
  color: from.look.color,
  prompt: from.prompt.value,
  harness: from.harness?.value ?? null,
  model: from.model?.value ?? null,
  effort: from.effort?.value ?? null,
  repositories: from.repositories?.map((each) => each.value) ?? null,
  tools: from.tools.map((each) => each.value),
  taskLines: from.tasks.lines.map((each) => each.value),
  taskFiling: from.tasks.file,
  maxOpenTasks: from.tasks.maxOpen,
  monthlyCeiling: from.monthlyCeiling.dollars,
  routines: from.routines.map((each) => ({
    key: each.key,
    trigger: each.trigger.value,
    instruction: each.instruction,
  })),
  paused: from.paused,
  pausedAt: from.pausedAt,
  managedBy: from.managedBy,
});

const refusedAs = (error: unknown, saved: Agent): unknown => {
  if (violates(error, UNIQUE_VIOLATION, 'agent_workspace_name_idx')) {
    return new AgentNameTakenError(saved.name.value);
  }

  return violates(error, UNIQUE_VIOLATION, 'agent_team_key_idx')
    ? new AgentAlreadyExistsError(saved.key.value)
    : error;
};

@Injectable()
export class DrizzleAgents implements AgentRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  withId(id: AgentId): Promise<Agent | null> {
    return this.first(eq(agent.id, id.value));
  }

  async locked(id: AgentId): Promise<Agent | null> {
    if (!this.context.transacting) {
      throw new Error('A lock on an agent needs a transaction');
    }

    const row = firstOf(
      await this.context.db
        .select()
        .from(agent)
        .where(eq(agent.id, id.value))
        .for('no key update'),
    );

    return row ? rehydrated(row) : null;
  }

  at(teamId: TeamId, key: AgentKey): Promise<Agent | null> {
    return this.first(
      and(eq(agent.teamId, teamId.value), eq(agent.key, key.value)),
    );
  }

  named(workspaceId: WorkspaceId, name: AgentName): Promise<Agent | null> {
    return this.first(
      and(
        eq(agent.workspaceId, workspaceId.value),
        sql`lower(${agent.name}) = lower(${name.value})`,
      ),
    );
  }

  ofTeam(teamId: TeamId): Promise<readonly Agent[]> {
    return this.oldestFirst(eq(agent.teamId, teamId.value));
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly Agent[]> {
    return this.oldestFirst(eq(agent.workspaceId, workspaceId.value));
  }

  async rosterOf(teamId: TeamId): Promise<AgentRoster> {
    if (!this.context.transacting) {
      throw new Error('A lock on the agents of a team needs a transaction');
    }

    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`team-agents:${teamId.value}`}, 0))`,
    );

    return AgentRoster.of(await this.ofTeam(teamId));
  }

  async save(saved: Agent): Promise<void> {
    await this.context.inTransaction(async () => {
      try {
        await this.stored(saved);
      } catch (error) {
        throw refusedAs(error, saved);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: Agent): Promise<void> {
    if (saved.isNew) {
      await this.context.db.insert(agent).values({
        id: saved.id.value,
        workspaceId: saved.workspaceId.value,
        teamId: saved.teamId.value,
        key: saved.key.value,
        ...settingsOf(saved),
        createdAt: saved.createdAt,
        version: 1,
      });

      return;
    }

    const inPlace = and(
      eq(agent.id, saved.id.value),
      eq(agent.version, saved.version),
    );
    const touched = saved.isDeleted
      ? await this.context.db
          .delete(agent)
          .where(inPlace)
          .returning({ id: agent.id })
      : await this.context.db
          .update(agent)
          .set({ ...settingsOf(saved), version: saved.version + 1 })
          .where(inPlace)
          .returning({ id: agent.id });

    if (touched.length === 0) {
      throw new AgentVersionConflictError(saved.name.value);
    }
  }

  private async first(where: SQL | undefined): Promise<Agent | null> {
    const row = firstOf(
      await this.context.db.select().from(agent).where(where).limit(1),
    );

    return row ? rehydrated(row) : null;
  }

  private async oldestFirst(where: SQL): Promise<readonly Agent[]> {
    const rows = await this.context.db
      .select()
      .from(agent)
      .where(where)
      .orderBy(asc(agent.createdAt), asc(agent.id));

    return rows.map(rehydrated);
  }
}
