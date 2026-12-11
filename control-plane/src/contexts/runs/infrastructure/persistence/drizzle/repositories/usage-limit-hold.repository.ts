import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { UsageLimitHold } from '@runs/domain/aggregates/usage-limit-hold.aggregate';
import { UsageLimitHoldVersionConflictError } from '@runs/domain/exceptions/usage-limit-hold-version-conflict.error';
import type { UsageLimitHoldRepository } from '@runs/domain/repositories/usage-limit-hold.repository';
import { usageLimitHold } from '@runs/infrastructure/persistence/drizzle/schemas/usage-limit-hold.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, inArray } from 'drizzle-orm';

type Row = typeof usageLimitHold.$inferSelect;

const toHold = (row: Row): UsageLimitHold =>
  UsageLimitHold.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    harness: HarnessId.of(row.harness),
    since: row.since,
    until: row.until,
    strikes: row.strikes,
    probe:
      row.probeRunId !== null && row.probedAt !== null
        ? {
            runId: RunId.of(row.probeRunId),
            at: row.probedAt,
            passedAt: row.probePassedAt,
          }
        : null,
    version: row.version,
  });

const stateOf = (hold: UsageLimitHold) => ({
  since: hold.since,
  until: hold.until,
  strikes: hold.strikes,
  probeRunId: hold.probe?.runId.value ?? null,
  probedAt: hold.probe?.at ?? null,
  probePassedAt: hold.probe?.passedAt ?? null,
  opensAt: hold.opensAt,
});

@Injectable()
export class DrizzleUsageLimitHoldRepository implements UsageLimitHoldRepository {
  constructor(private readonly context: DrizzleContext) {}

  async find(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<UsageLimitHold | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(usageLimitHold)
        .where(
          and(
            eq(usageLimitHold.workspaceId, workspaceId.value),
            eq(usageLimitHold.harness, harness.value),
          ),
        )
        .limit(1),
    );

    return row ? toHold(row) : null;
  }

  async in(
    workspaceIds: readonly WorkspaceId[],
  ): Promise<readonly UsageLimitHold[]> {
    if (workspaceIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(usageLimitHold)
      .where(
        inArray(usageLimitHold.workspaceId, [
          ...new Set(workspaceIds.map((each) => each.value)),
        ]),
      );

    return rows.map(toHold);
  }

  async save(hold: UsageLimitHold): Promise<void> {
    const written =
      hold.version === 0
        ? await this.context.db
            .insert(usageLimitHold)
            .values({
              workspaceId: hold.workspaceId.value,
              harness: hold.harness.value,
              ...stateOf(hold),
              version: 1,
            })
            .onConflictDoNothing()
            .returning({ harness: usageLimitHold.harness })
        : await this.context.db
            .update(usageLimitHold)
            .set({ ...stateOf(hold), version: hold.version + 1 })
            .where(
              and(
                eq(usageLimitHold.workspaceId, hold.workspaceId.value),
                eq(usageLimitHold.harness, hold.harness.value),
                eq(usageLimitHold.version, hold.version),
              ),
            )
            .returning({ harness: usageLimitHold.harness });

    if (written.length === 0) {
      throw new UsageLimitHoldVersionConflictError(hold.harness.value);
    }
  }
}
