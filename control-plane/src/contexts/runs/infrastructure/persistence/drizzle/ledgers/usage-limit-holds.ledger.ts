import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { UsageLimitHoldsPort } from '@runs/application/ports/usage-limit-holds.port';
import { UsageLimitHold } from '@runs/domain/value-objects/usage-limit-hold.vo';
import { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import { usageLimitHold } from '@runs/infrastructure/persistence/drizzle/schemas/usage-limit-hold.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gt, sql } from 'drizzle-orm';

type Row = typeof usageLimitHold.$inferSelect;

const holdOf = (row: Row): UsageLimitHold =>
  UsageLimitHold.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    harness: HarnessId.of(row.harness),
    limit: UsageLimit.rehydrate({
      message: row.message,
      resetsAt: row.resetsAt,
      resetKnown: row.resetKnown,
    }),
    since: row.hitAt,
    runId: RunId.of(row.runId),
  });

@Injectable()
export class DrizzleUsageLimitHolds implements UsageLimitHoldsPort {
  constructor(private readonly context: DrizzleContext) {}

  async lock(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<UsageLimitHold | null> {
    // A row lock cannot lock a hold that does not exist yet, so two first hits would both start one.
    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`usage-limit-hold:${workspaceId.value}:${harness.value}`}, 0))`,
    );

    const row = firstOf(
      await this.context.db
        .select()
        .from(usageLimitHold)
        .where(
          and(
            eq(usageLimitHold.workspaceId, workspaceId.value),
            eq(usageLimitHold.harness, harness.value),
          ),
        ),
    );

    return row ? holdOf(row) : null;
  }

  async save(hold: UsageLimitHold): Promise<void> {
    const values = {
      message: hold.limit.message,
      resetsAt: hold.limit.resetsAt,
      resetKnown: hold.limit.resetKnown,
      hitAt: hold.since,
      runId: hold.runId.value,
    };

    await this.context.db
      .insert(usageLimitHold)
      .values({
        workspaceId: hold.workspaceId.value,
        harness: hold.harness.value,
        ...values,
      })
      .onConflictDoUpdate({
        target: [usageLimitHold.workspaceId, usageLimitHold.harness],
        set: values,
      });
  }

  async activeIn(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly UsageLimitHold[]> {
    const rows = await this.context.db
      .select()
      .from(usageLimitHold)
      .where(
        and(
          eq(usageLimitHold.workspaceId, workspaceId.value),
          gt(usageLimitHold.resetsAt, now),
        ),
      )
      .orderBy(asc(usageLimitHold.harness));

    return rows.map(holdOf);
  }
}
