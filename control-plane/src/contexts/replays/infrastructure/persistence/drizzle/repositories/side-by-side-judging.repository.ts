import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SideBySideJudging } from '@replays/domain/aggregates/side-by-side-judging.aggregate';
import { SideBySideJudgingVersionConflictError } from '@replays/domain/exceptions/side-by-side-judging-version-conflict.error';
import type { SideBySideJudgingRepository } from '@replays/domain/repositories/side-by-side-judging.repository';
import {
  sideBySideJudgingRow,
  toSideBySideJudging,
} from '@replays/infrastructure/persistence/drizzle/mappers/side-by-side-judging.mapper';
import { sideBySideJudging } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';

const keyOf = (judging: SideBySideJudging) =>
  and(
    eq(sideBySideJudging.runId, judging.runId.value),
    eq(sideBySideJudging.otherRunId, judging.otherRunId.value),
    eq(sideBySideJudging.version, judging.version),
  );

const conflictOver = (judging: SideBySideJudging) =>
  new SideBySideJudgingVersionConflictError(
    judging.runId.value,
    judging.otherRunId.value,
  );

@Injectable()
export class DrizzleSideBySideJudgingRepository implements SideBySideJudgingRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: SideBySideJudging): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(sideBySideJudging)
        .values(sideBySideJudgingRow(added))
        .onConflictDoNothing({
          target: [sideBySideJudging.runId, sideBySideJudging.otherRunId],
        })
        .returning({ runId: sideBySideJudging.runId });

      if (written.length === 0) {
        throw conflictOver(added);
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: SideBySideJudging): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = saved.isDeleted
        ? await this.context.db
            .delete(sideBySideJudging)
            .where(keyOf(saved))
            .returning({ runId: sideBySideJudging.runId })
        : await this.context.db
            .update(sideBySideJudging)
            .set({ ...sideBySideJudgingRow(saved), version: saved.version + 1 })
            .where(keyOf(saved))
            .returning({ runId: sideBySideJudging.runId });

      if (written.length === 0) {
        throw conflictOver(saved);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async of(runId: RunId, otherRunId: RunId): Promise<SideBySideJudging | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(sideBySideJudging)
        .where(
          and(
            eq(sideBySideJudging.runId, runId.value),
            eq(sideBySideJudging.otherRunId, otherRunId.value),
          ),
        )
        .limit(1),
    );

    return row ? toSideBySideJudging(row) : null;
  }

  async ofTeam(teamId: TeamId): Promise<readonly SideBySideJudging[]> {
    const rows = await this.context.db
      .select()
      .from(sideBySideJudging)
      .where(eq(sideBySideJudging.teamId, teamId.value));

    return rows.map(toSideBySideJudging);
  }

  async nextDueJob(now: Date): Promise<SideBySideJudging | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(sideBySideJudging)
        .where(
          and(
            eq(sideBySideJudging.pending, true),
            or(
              isNull(sideBySideJudging.jobDueAt),
              lte(sideBySideJudging.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(sideBySideJudging.queuedAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? toSideBySideJudging(row) : null;
  }
}
