import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  HarnessHold,
  isProbeTrigger,
  type ProbeTrigger,
} from '@runs/domain/aggregates/harness-hold.aggregate';
import { HarnessHoldVersionConflictError } from '@runs/domain/exceptions/harness-hold-version-conflict.error';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import {
  type HoldCause,
  isHoldCause,
} from '@runs/domain/value-objects/hold-cause';
import {
  harnessHold,
  type ProbeRunnerRecord,
} from '@runs/infrastructure/persistence/drizzle/schemas/harness-hold.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, inArray } from 'drizzle-orm';

type Row = typeof harnessHold.$inferSelect;

const causeOf = (raw: string): HoldCause => {
  if (!isHoldCause(raw)) {
    throw new InconsistentStateError('harness hold', `has no cause ${raw}`);
  }

  return raw;
};

const triggerOf = (raw: string): ProbeTrigger => {
  if (!isProbeTrigger(raw)) {
    throw new InconsistentStateError(
      'harness hold',
      `let a run through for ${raw}`,
    );
  }

  return raw;
};

const runnerOf = (
  record: ProbeRunnerRecord | null,
  probedAt: Date,
): RunnerId | null =>
  record?.probedAt === probedAt.toISOString()
    ? RunnerId.of(record.runnerId)
    : null;

const toHold = (row: Row): HarnessHold =>
  HarnessHold.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    harness: HarnessId.of(row.harness),
    cause: causeOf(row.cause),
    since: row.since,
    until: row.until,
    strikes: row.strikes,
    probe:
      row.probeRunId !== null && row.probedAt !== null
        ? {
            runId: RunId.of(row.probeRunId),
            runner: runnerOf(row.probeRunner, row.probedAt),
            at: row.probedAt,
            passedAt: row.probePassedAt,
            trigger: triggerOf(row.probeTrigger),
          }
        : null,
    retryRequestedAt: row.retryRequestedAt,
    retryCooldownUntil: row.retryCooldownUntil,
    retryFailures: row.retryFailures,
    version: row.version,
  });

const stateOf = (hold: HarnessHold) => ({
  cause: hold.cause,
  since: hold.since,
  until: hold.until,
  strikes: hold.strikes,
  probeRunId: hold.probe?.runId.value ?? null,
  probeRunner: hold.probe?.runner
    ? {
        runnerId: hold.probe.runner.value,
        probedAt: hold.probe.at.toISOString(),
      }
    : null,
  probedAt: hold.probe?.at ?? null,
  probePassedAt: hold.probe?.passedAt ?? null,
  probeTrigger: hold.probe?.trigger ?? 'expiry',
  retryRequestedAt: hold.retryRequestedAt,
  retryCooldownUntil: hold.retryCooldownUntil,
  retryFailures: hold.retryFailures,
  opensAt: hold.opensAt,
});

@Injectable()
export class DrizzleHarnessHoldRepository implements HarnessHoldRepository {
  constructor(private readonly context: DrizzleContext) {}

  async find(
    workspaceId: WorkspaceId,
    harness: HarnessId,
  ): Promise<HarnessHold | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(harnessHold)
        .where(
          and(
            eq(harnessHold.workspaceId, workspaceId.value),
            eq(harnessHold.harness, harness.value),
          ),
        )
        .limit(1),
    );

    return row ? toHold(row) : null;
  }

  async in(
    workspaceIds: readonly WorkspaceId[],
  ): Promise<readonly HarnessHold[]> {
    if (workspaceIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(harnessHold)
      .where(
        inArray(harnessHold.workspaceId, [
          ...new Set(workspaceIds.map((each) => each.value)),
        ]),
      );

    return rows.map(toHold);
  }

  async save(hold: HarnessHold): Promise<void> {
    const written =
      hold.version === 0
        ? await this.context.db
            .insert(harnessHold)
            .values({
              workspaceId: hold.workspaceId.value,
              harness: hold.harness.value,
              ...stateOf(hold),
              version: 1,
            })
            .onConflictDoNothing()
            .returning({ harness: harnessHold.harness })
        : await this.context.db
            .update(harnessHold)
            .set({ ...stateOf(hold), version: hold.version + 1 })
            .where(
              and(
                eq(harnessHold.workspaceId, hold.workspaceId.value),
                eq(harnessHold.harness, hold.harness.value),
                eq(harnessHold.version, hold.version),
              ),
            )
            .returning({ harness: harnessHold.harness });

    if (written.length === 0) {
      throw new HarnessHoldVersionConflictError(hold.harness.value);
    }
  }
}
