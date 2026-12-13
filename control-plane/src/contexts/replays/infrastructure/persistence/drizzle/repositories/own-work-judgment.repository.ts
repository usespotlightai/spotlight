import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import { OwnWorkJudgmentVersionConflictError } from '@replays/domain/exceptions/own-work-judgment-version-conflict.error';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  checksRow,
  judgingOf,
  judgingRow,
} from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { ownWorkJudgment } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, desc, eq, inArray } from 'drizzle-orm';

type Row = typeof ownWorkJudgment.$inferSelect;

const toJudgment = (row: Row): OwnWorkJudgment => {
  const judging = judgingOf(row.judging);

  if (!judging) {
    throw new InconsistentStateError(
      'own work judgment',
      'has no judging stored',
    );
  }

  return OwnWorkJudgment.rehydrate({
    replayId: ReplayId.of(row.replayId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    original: RunId.of(row.originalRunId),
    taskId: TaskId.of(row.taskId),
    reference:
      row.referenceRunId === null
        ? null
        : AcceptedReference.of({
            run: RunId.of(row.referenceRunId),
            stacks: row.referenceStacks,
          }),
    checks: row.checks ? ChangeChecks.rehydrate(row.checks) : null,
    judging,
    requestedAt: row.requestedAt,
    version: row.version,
  });
};

const columnsOf = (judgment: OwnWorkJudgment) => ({
  checks: checksRow(judgment.checks),
  judging: judgingRow(judgment.judging) ?? { verdict: null, unjudged: null },
  pending: judgment.isPending,
});

const keyOf = (judgment: OwnWorkJudgment) =>
  and(
    eq(ownWorkJudgment.replayId, judgment.replayId.value),
    eq(ownWorkJudgment.originalRunId, judgment.original.value),
    eq(ownWorkJudgment.version, judgment.version),
  );

@Injectable()
export class DrizzleOwnWorkJudgmentRepository implements OwnWorkJudgmentRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async ofReplays(
    replayIds: readonly ReplayId[],
  ): Promise<readonly OwnWorkJudgment[]> {
    if (replayIds.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(ownWorkJudgment)
      .where(
        inArray(
          ownWorkJudgment.replayId,
          replayIds.map((each) => each.value),
        ),
      );

    return rows.map(toJudgment);
  }

  async pendingOf(original: RunId): Promise<readonly OwnWorkJudgment[]> {
    const rows = await this.context.db
      .select()
      .from(ownWorkJudgment)
      .where(
        and(
          eq(ownWorkJudgment.originalRunId, original.value),
          eq(ownWorkJudgment.pending, true),
        ),
      )
      .orderBy(desc(ownWorkJudgment.requestedAt));

    return rows.map(toJudgment);
  }

  async ofOriginal(original: RunId): Promise<readonly OwnWorkJudgment[]> {
    const rows = await this.context.db
      .select()
      .from(ownWorkJudgment)
      .where(eq(ownWorkJudgment.originalRunId, original.value));

    return rows.map(toJudgment);
  }

  async newestOf(original: RunId): Promise<OwnWorkJudgment | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(ownWorkJudgment)
        .where(eq(ownWorkJudgment.originalRunId, original.value))
        .orderBy(desc(ownWorkJudgment.requestedAt))
        .limit(1),
    );

    return row ? toJudgment(row) : null;
  }

  async add(added: OwnWorkJudgment): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(ownWorkJudgment)
        .values({
          replayId: added.replayId.value,
          originalRunId: added.original.value,
          workspaceId: added.workspaceId.value,
          taskId: added.taskId.value,
          referenceRunId: added.reference?.run.value ?? null,
          referenceStacks: [...(added.reference?.stacks ?? [])],
          requestedAt: added.requestedAt,
          ...columnsOf(added),
          version: added.version,
        })
        .onConflictDoNothing()
        .returning({ replayId: ownWorkJudgment.replayId });

      if (written.length === 0) {
        throw new OwnWorkJudgmentVersionConflictError(added.original);
      }
      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: OwnWorkJudgment): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = saved.isDeleted
        ? await this.context.db
            .delete(ownWorkJudgment)
            .where(keyOf(saved))
            .returning({ replayId: ownWorkJudgment.replayId })
        : await this.context.db
            .update(ownWorkJudgment)
            .set({ ...columnsOf(saved), version: saved.version + 1 })
            .where(keyOf(saved))
            .returning({ replayId: ownWorkJudgment.replayId });

      if (written.length === 0) {
        throw new OwnWorkJudgmentVersionConflictError(saved.original);
      }
      await this.events.dispatch(saved.pullEvents());
    });
  }
}
