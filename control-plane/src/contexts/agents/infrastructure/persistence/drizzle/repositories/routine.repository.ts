import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { RoutineVersionConflictError } from '@agents/domain/exceptions/routine-version-conflict.error';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { routine } from '@agents/infrastructure/persistence/drizzle/schemas/routine.schema';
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
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, lte, ne, type SQL } from 'drizzle-orm';

const rehydrated = (row: typeof routine.$inferSelect): Routine =>
  Routine.rehydrate({
    id: RoutineId.of(row.id),
    agent: {
      id: AgentId.of(row.agentId),
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
    },
    by: RoutineAuthor.of({ kind: row.authorKind, id: row.authorId }),
    key: row.key,
    declaredIn: row.declaredIn,
    task: RoutineTask.of(row),
    schedule: RoutineSchedule.rehydrate(row.schedule),
    place: WakeUpPlace.rehydrate({
      kind: row.placeKind,
      reference: row.placeReference,
      personId: row.personId,
    }),
    state: row.state,
    nextDueAt: row.nextDueAt,
    turns: row.turns,
    failures: row.failures,
    idleTurns: row.idleTurns,
    countedWakeUp:
      row.countedWakeUpId === null ? null : WakeUpId.of(row.countedWakeUpId),
    createdAt: row.createdAt,
    version: row.version,
  });

const rowOf = (from: Routine) => ({
  agentId: from.agent.id.value,
  workspaceId: from.agent.workspaceId.value,
  teamId: from.agent.teamId.value,
  authorKind: from.by.kind,
  authorId: from.by.id,
  key: from.key,
  declaredIn: from.declaredIn,
  title: from.task.title,
  instruction: from.task.instruction,
  schedule: from.schedule.value,
  event:
    from.schedule.value.kind === 'event' ? from.schedule.value.event : null,
  placeKind: from.place.kind,
  placeReference: from.place.reference,
  personId: from.place.person?.value ?? null,
  state: from.state,
  nextDueAt: from.nextDueAt,
  turns: from.turns,
  failures: from.failures,
  idleTurns: from.idleTurns,
  countedWakeUpId: from.countedWakeUp?.value ?? null,
  createdAt: from.createdAt,
});

@Injectable()
export class DrizzleRoutines implements RoutineRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async withId(id: RoutineId): Promise<Routine | null> {
    return firstOf(await this.where(eq(routine.id, id.value))) ?? null;
  }

  ofAgent(agentId: AgentId): Promise<readonly Routine[]> {
    return this.where(
      and(eq(routine.agentId, agentId.value), ne(routine.state, 'finished')),
    );
  }

  async waitingFor(
    event: string,
    teamIds: readonly TeamId[],
  ): Promise<readonly Routine[]> {
    return teamIds.length === 0
      ? []
      : this.where(
          and(
            eq(routine.event, event),
            eq(routine.state, 'active'),
            inArray(
              routine.teamId,
              teamIds.map((each) => each.value),
            ),
          ),
        );
  }

  async dueAt(moment: Date, max: number): Promise<readonly Routine[]> {
    const rows = await this.context.db
      .select()
      .from(routine)
      .where(lte(routine.nextDueAt, moment))
      .orderBy(asc(routine.nextDueAt))
      .limit(max);

    return rows.map(rehydrated);
  }

  async save(saved: Routine): Promise<void> {
    await this.context.inTransaction(async () => {
      try {
        await this.stored(saved);
      } catch (error) {
        throw violates(error, UNIQUE_VIOLATION, 'routine_agent_key_idx')
          ? new RoutineVersionConflictError(saved.task.title)
          : error;
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async removeOf(agentId: AgentId): Promise<void> {
    await this.context.db
      .delete(routine)
      .where(eq(routine.agentId, agentId.value));
  }

  private async stored(saved: Routine): Promise<void> {
    if (saved.isNew) {
      await this.context.db
        .insert(routine)
        .values({ id: saved.id.value, ...rowOf(saved), version: 1 });

      return;
    }

    const inPlace = and(
      eq(routine.id, saved.id.value),
      eq(routine.version, saved.version),
    );
    const touched = saved.isCancelled
      ? await this.context.db
          .delete(routine)
          .where(inPlace)
          .returning({ id: routine.id })
      : await this.context.db
          .update(routine)
          .set({ ...rowOf(saved), version: saved.version + 1 })
          .where(inPlace)
          .returning({ id: routine.id });

    if (touched.length === 0) {
      throw new RoutineVersionConflictError(saved.task.title);
    }
  }

  private async where(where: SQL | undefined): Promise<readonly Routine[]> {
    const rows = await this.context.db
      .select()
      .from(routine)
      .where(where)
      .orderBy(asc(routine.createdAt), asc(routine.id));

    return rows.map(rehydrated);
  }
}
