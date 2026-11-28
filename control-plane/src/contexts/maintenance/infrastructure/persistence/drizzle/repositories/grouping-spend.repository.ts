import { GroupingSpend } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { GroupingSpendVersionConflictError } from '@maintenance/domain/exceptions/grouping-spend-version-conflict.error';
import type { GroupingSpendRepository } from '@maintenance/domain/repositories/grouping-spend.repository';
import { groupingSpend } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, arrayContains, eq } from 'drizzle-orm';

type Row = typeof groupingSpend.$inferSelect;

const spendOf = (row: Row): GroupingSpend =>
  GroupingSpend.rehydrate({
    teamId: TeamId.of(row.teamId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    month: row.month,
    spentUsd: row.spentUsd,
    sessions: row.sessions,
    unpriced: row.unpriced,
    estimated: row.estimated,
    reserved: row.reserved,
    version: row.version,
  });

@Injectable()
export class DrizzleGroupingSpendRepository implements GroupingSpendRepository {
  constructor(private readonly context: DrizzleContext) {}

  async of(teamId: TeamId, month: string): Promise<GroupingSpend | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(groupingSpend)
        .where(
          and(
            eq(groupingSpend.teamId, teamId.value),
            eq(groupingSpend.month, month),
          ),
        ),
    );

    return row ? spendOf(row) : null;
  }

  async holding(
    teamId: TeamId,
    session: string,
  ): Promise<GroupingSpend | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(groupingSpend)
        .where(
          and(
            eq(groupingSpend.teamId, teamId.value),
            arrayContains(groupingSpend.reserved, [session]),
          ),
        )
        .for('update'),
    );

    return row ? spendOf(row) : null;
  }

  async ofTeam(teamId: TeamId): Promise<GroupingSpend[]> {
    const rows = await this.context.db
      .select()
      .from(groupingSpend)
      .where(eq(groupingSpend.teamId, teamId.value));

    return rows.map(spendOf);
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<GroupingSpend[]> {
    const rows = await this.context.db
      .select()
      .from(groupingSpend)
      .where(eq(groupingSpend.workspaceId, workspaceId.value));

    return rows.map(spendOf);
  }

  async month(input: {
    teamId: TeamId;
    workspaceId: WorkspaceId;
    at: Date;
  }): Promise<GroupingSpend> {
    const none = GroupingSpend.none(input);

    await this.context.db
      .insert(groupingSpend)
      .values({
        teamId: none.teamId.value,
        month: none.month,
        workspaceId: none.workspaceId.value,
        spentUsd: none.spentUsd,
        sessions: none.sessions,
        unpriced: none.unpriced,
        estimated: none.estimated,
        reserved: [...none.reserved],
        version: none.version,
      })
      .onConflictDoNothing();

    const row = firstOf(
      await this.context.db
        .select()
        .from(groupingSpend)
        .where(
          and(
            eq(groupingSpend.teamId, none.teamId.value),
            eq(groupingSpend.month, none.month),
          ),
        )
        .for('update'),
    );

    if (!row) {
      throw new GroupingSpendVersionConflictError();
    }

    return spendOf(row);
  }

  async save(saved: GroupingSpend): Promise<void> {
    const written = await this.context.db
      .update(groupingSpend)
      .set({
        spentUsd: saved.spentUsd,
        sessions: saved.sessions,
        unpriced: saved.unpriced,
        estimated: saved.estimated,
        reserved: [...saved.reserved],
        version: saved.version + 1,
      })
      .where(
        and(
          eq(groupingSpend.teamId, saved.teamId.value),
          eq(groupingSpend.month, saved.month),
          eq(groupingSpend.version, saved.version),
        ),
      )
      .returning({ teamId: groupingSpend.teamId });

    if (written.length === 0) {
      throw new GroupingSpendVersionConflictError();
    }
  }

  async remove(removed: GroupingSpend): Promise<void> {
    const gone = await this.context.db
      .delete(groupingSpend)
      .where(
        and(
          eq(groupingSpend.teamId, removed.teamId.value),
          eq(groupingSpend.month, removed.month),
          eq(groupingSpend.version, removed.version),
        ),
      )
      .returning({ teamId: groupingSpend.teamId });

    if (gone.length === 0) {
      throw new GroupingSpendVersionConflictError();
    }
  }
}
