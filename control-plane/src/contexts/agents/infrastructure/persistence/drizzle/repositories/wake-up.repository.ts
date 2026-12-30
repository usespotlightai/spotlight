import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpVersionConflictError } from '@agents/domain/exceptions/wake-up-version-conflict.error';
import type { WakeUpRepository } from '@agents/domain/repositories/wake-up.repository';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { OTHER_LANE } from '@agents/domain/value-objects/wake-up-lane';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import type { WakeUpState } from '@agents/domain/value-objects/wake-up-state';
import {
  wakeUp,
  wakeUpCause,
} from '@agents/infrastructure/persistence/drizzle/schemas/wake-up.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

const IN_FLIGHT = ['admitted', 'started'] as const;

const isInFlight = (state: WakeUpState): boolean =>
  IN_FLIGHT.some((each) => each === state);

const causeOf = (row: typeof wakeUpCause.$inferSelect): WakeUpCause =>
  WakeUpCause.of({
    ...row,
    routine: row.routineId === null ? null : RoutineId.of(row.routineId),
  });

const rehydrated = (
  row: typeof wakeUp.$inferSelect,
  causes: readonly WakeUpCause[],
): WakeUp =>
  WakeUp.rehydrate({
    id: WakeUpId.of(row.id),
    agent: {
      id: AgentId.of(row.agentId),
      workspaceId: WorkspaceId.of(row.workspaceId),
      teamId: TeamId.of(row.teamId),
    },
    place: WakeUpPlace.rehydrate({
      kind: row.placeKind,
      reference: row.placeReference,
      personId: row.personId,
    }),
    causes,
    state: row.state,
    lane: isInFlight(row.state) ? row.lane : null,
    runId: row.runId === null ? null : RunId.of(row.runId),
    outcome: row.outcome,
    requestedAt: row.requestedAt,
    movedAt: row.movedAt,
    closedAt: row.closedAt,
    version: row.version,
  });

@Injectable()
export class DrizzleWakeUps implements WakeUpRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  withId(id: WakeUpId): Promise<WakeUp | null> {
    return this.first(eq(wakeUp.id, id.value));
  }

  ofRun(runId: RunId): Promise<WakeUp | null> {
    return this.first(eq(wakeUp.runId, runId.value));
  }

  async lockOf(agentId: AgentId): Promise<void> {
    if (!this.context.transacting) {
      throw new Error('A lock on the wake-ups of an agent needs a transaction');
    }

    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`agent-wake-ups:${agentId.value}`}, 0))`,
    );
  }

  async withCause(agentId: AgentId, key: string): Promise<WakeUp | null> {
    const joined = firstOf(
      await this.context.db
        .select({ id: wakeUpCause.wakeUpId })
        .from(wakeUpCause)
        .where(
          and(eq(wakeUpCause.agentId, agentId.value), eq(wakeUpCause.key, key)),
        ),
    );

    return joined ? this.withId(WakeUpId.of(joined.id)) : null;
  }

  waitingIn(agentId: AgentId, queue: string): Promise<WakeUp | null> {
    return this.first(
      and(
        eq(wakeUp.agentId, agentId.value),
        eq(wakeUp.placeKey, queue),
        eq(wakeUp.state, 'waiting'),
      ),
    );
  }

  waitingOf(agentId: AgentId): Promise<readonly WakeUp[]> {
    return this.oldestFirst(
      and(eq(wakeUp.agentId, agentId.value), eq(wakeUp.state, 'waiting')),
    );
  }

  inFlightOf(agentId: AgentId): Promise<readonly WakeUp[]> {
    return this.oldestFirst(
      and(
        eq(wakeUp.agentId, agentId.value),
        inArray(wakeUp.state, [...IN_FLIGHT]),
      ),
    );
  }

  inFlightSince(
    before: Date,
    max: number,
    after: WakeUp | null,
  ): Promise<readonly WakeUp[]> {
    return this.oldestFirst(
      and(
        inArray(wakeUp.state, [...IN_FLIGHT]),
        lt(wakeUp.movedAt, before),
        after
          ? or(
              gt(wakeUp.requestedAt, after.requestedAt),
              and(
                eq(wakeUp.requestedAt, after.requestedAt),
                gt(wakeUp.id, after.id.value),
              ),
            )
          : undefined,
      ),
      max,
    );
  }

  someOf(agentId: AgentId, max: number): Promise<readonly WakeUp[]> {
    return this.oldestFirst(eq(wakeUp.agentId, agentId.value), max);
  }

  recentOf(
    agentId: AgentId,
    viewer: UserId,
    max: number,
  ): Promise<readonly WakeUp[]> {
    return this.ordered(
      and(
        eq(wakeUp.agentId, agentId.value),
        or(isNull(wakeUp.personId), eq(wakeUp.personId, viewer.value)),
      ),
      max,
      desc,
    );
  }

  async save(saved: WakeUp): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: WakeUp): Promise<void> {
    const progress = {
      state: saved.state,
      lane: saved.lane ?? OTHER_LANE,
      runId: saved.runId?.value ?? null,
      outcome: saved.outcome,
      movedAt: saved.movedAt,
      closedAt: saved.closedAt,
    };

    const inPlace = and(
      eq(wakeUp.id, saved.id.value),
      eq(wakeUp.version, saved.version),
    );

    if (saved.isDeleted) {
      const deleted = await this.context.db
        .delete(wakeUp)
        .where(inPlace)
        .returning({ id: wakeUp.id });

      if (deleted.length === 0) {
        throw new WakeUpVersionConflictError();
      }

      return;
    }

    if (saved.isNew) {
      await this.context.db.insert(wakeUp).values({
        id: saved.id.value,
        agentId: saved.agent.id.value,
        workspaceId: saved.agent.workspaceId.value,
        teamId: saved.agent.teamId.value,
        placeKind: saved.place.kind,
        placeReference: saved.place.reference,
        personId: saved.place.person?.value ?? null,
        placeKey: saved.queue,
        requestedAt: saved.requestedAt,
        version: 1,
        ...progress,
      });
    } else {
      const touched = await this.context.db
        .update(wakeUp)
        .set({ ...progress, version: saved.version + 1 })
        .where(inPlace)
        .returning({ id: wakeUp.id });

      if (touched.length === 0) {
        throw new WakeUpVersionConflictError();
      }

      await this.withoutClosedQuestions(saved);
    }

    // Those stored before stay as they are.
    await this.context.db
      .insert(wakeUpCause)
      .values(
        saved.causes.map((each, position) => ({
          wakeUpId: saved.id.value,
          position,
          agentId: saved.agent.id.value,
          key: each.key,
          kind: each.kind,
          subject: each.subject,
          instruction: each.instruction,
          late: each.late,
          routineId: each.routine?.value ?? null,
          happened: each.happened,
        })),
      )
      .onConflictDoNothing({
        target: [wakeUpCause.wakeUpId, wakeUpCause.position],
      });
  }

  // A question that is closed leaves its wake-up. The other causes are stored anew then, as their positions change.
  private async withoutClosedQuestions(saved: WakeUp): Promise<void> {
    const ofThis = eq(wakeUpCause.wakeUpId, saved.id.value);
    const closed = await this.context.db
      .delete(wakeUpCause)
      .where(
        and(
          ofThis,
          notInArray(
            wakeUpCause.key,
            saved.causes.map((each) => each.key),
          ),
        ),
      )
      .returning({ key: wakeUpCause.key });

    if (closed.length > 0) {
      await this.context.db.delete(wakeUpCause).where(ofThis);
    }
  }

  private async first(where: SQL | undefined): Promise<WakeUp | null> {
    return firstOf(await this.oldestFirst(where, 1)) ?? null;
  }

  private oldestFirst(
    where: SQL | undefined,
    max = Number.MAX_SAFE_INTEGER,
  ): Promise<readonly WakeUp[]> {
    return this.ordered(where, max, asc);
  }

  private async ordered(
    where: SQL | undefined,
    max: number,
    by: typeof asc | typeof desc,
  ): Promise<readonly WakeUp[]> {
    const rows = await this.context.db
      .select()
      .from(wakeUp)
      .where(where)
      .orderBy(by(wakeUp.requestedAt), by(wakeUp.id))
      .limit(max);

    if (rows.length === 0) {
      return [];
    }

    const causes = await this.context.db
      .select()
      .from(wakeUpCause)
      .where(
        inArray(
          wakeUpCause.wakeUpId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(wakeUpCause.position));

    // One without a cause was deleted between the two reads, as when the only question it was for was closed.
    return rows.flatMap((row) => {
      const its = causes.filter((each) => each.wakeUpId === row.id);

      return its.length > 0 ? [rehydrated(row, its.map(causeOf))] : [];
    });
  }
}
