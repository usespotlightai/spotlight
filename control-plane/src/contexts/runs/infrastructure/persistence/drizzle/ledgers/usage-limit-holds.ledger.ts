import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  UsageLimitHold,
  UsageLimitHoldsPort,
} from '@runs/application/ports/usage-limit-holds.port';
import type { UsageLimit } from '@runs/domain/value-objects/usage-limit.vo';
import { usageLimitHold } from '@runs/infrastructure/persistence/drizzle/schemas/usage-limit-hold.schema';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gt, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleUsageLimitHolds implements UsageLimitHoldsPort {
  constructor(private readonly context: DrizzleContext) {}

  async hold(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly limit: UsageLimit;
    readonly runId: RunId;
    readonly at: Date;
  }): Promise<void> {
    // A hold still in force when the next run hits the limit keeps its start and its run, and only moves later.
    const ongoing = sql`${usageLimitHold.resetsAt} > excluded.hit_at`;

    await this.context.db
      .insert(usageLimitHold)
      .values({
        workspaceId: input.workspaceId.value,
        harness: input.harness.value,
        message: input.limit.message,
        resetsAt: input.limit.resetsAt,
        resetKnown: input.limit.resetKnown,
        hitAt: input.at,
        runId: input.runId.value,
      })
      .onConflictDoUpdate({
        target: [usageLimitHold.workspaceId, usageLimitHold.harness],
        set: {
          message: sql`excluded.message`,
          resetsAt: sql`case when ${ongoing} then greatest(${usageLimitHold.resetsAt}, excluded.resets_at) else excluded.resets_at end`,
          resetKnown: sql`case when ${ongoing} and ${usageLimitHold.resetsAt} > excluded.resets_at then ${usageLimitHold.resetKnown} else excluded.reset_known end`,
          hitAt: sql`case when ${ongoing} then ${usageLimitHold.hitAt} else excluded.hit_at end`,
          runId: sql`case when ${ongoing} then ${usageLimitHold.runId} else excluded.run_id end`,
        },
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

    return rows.map((row) => ({
      harness: HarnessId.of(row.harness),
      message: row.message,
      resetsAt: row.resetsAt,
      resetKnown: row.resetKnown,
      since: row.hitAt,
    }));
  }
}
