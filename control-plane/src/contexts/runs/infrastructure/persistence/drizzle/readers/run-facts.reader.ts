import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type {
  QueuedRun,
  RunFactsReaderPort,
} from '@runs/application/ports/run-facts-reader.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import type { RequesterOwner } from '@runs/domain/value-objects/run-requester.vo';
import type { RunTurnState } from '@runs/domain/value-objects/run-turn.vo';
import {
  type QueuedRunWait,
  WaitCauses,
} from '@runs/domain/value-objects/run-waiting';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { toArchive } from '@runs/infrastructure/persistence/drizzle/mappers/working-copy-archive.mapper';
import { toRun } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import {
  run,
  runWait,
} from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { workingCopyArchive } from '@runs/infrastructure/persistence/drizzle/schemas/working-copy-archive.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  or,
} from 'drizzle-orm';

// A kept image that no longer reads as one names none.
const imageOf = (raw: string | null): RunnerImage | null =>
  raw !== null && RunnerImage.isWellFormed(raw) ? RunnerImage.of(raw) : null;

@Injectable()
export class DrizzleRunFactsReader implements RunFactsReaderPort {
  constructor(private readonly context: DrizzleContext) {}

  async runs(ids: readonly RunId[]): Promise<readonly Run[]> {
    const wanted = [...new Set(ids.map((each) => each.value))];

    if (wanted.length === 0) {
      return [];
    }

    const rows = await this.selected().where(inArray(run.id, wanted));

    return rows.map(toRun);
  }

  async queued(ids: readonly RunId[]): Promise<readonly QueuedRun[]> {
    const wanted = [...new Set(ids.map((each) => each.value))];

    if (wanted.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({
        id: run.id,
        workspaceId: run.workspaceId,
        harness: run.harness,
        queuedAt: run.queuedAt,
        reserved: isNotNull(run.reservedFor).mapWith(Boolean),
        provisionAttempts: run.provisionAttempts,
        nextProvisionAttemptAt: run.nextProvisionAttemptAt,
      })
      .from(run)
      .where(and(inArray(run.id, wanted), eq(run.state, 'queued')));

    return rows.map((row) => ({
      id: RunId.of(row.id),
      workspaceId: WorkspaceId.of(row.workspaceId),
      harness: HarnessId.of(row.harness),
      queuedAt: row.queuedAt,
      reserved: row.reserved,
      provisioning: Provisioning.rehydrate(
        row.provisionAttempts,
        row.nextProvisionAttemptAt,
      ),
    }));
  }

  async waits(
    ids: readonly RunId[],
  ): Promise<readonly (QueuedRunWait & { readonly runId: RunId })[]> {
    const wanted = [...new Set(ids.map((each) => each.value))];

    if (wanted.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(runWait)
      .where(inArray(runWait.runId, wanted));

    return rows.map((row) => ({
      runId: RunId.of(row.runId),
      ...WaitCauses.restored({
        reason: row.reason,
        hosts: row.quietHosts,
        since: row.quietSince,
        image: imageOf(row.image),
      }),
      queuedAt: row.queuedAt,
      since: row.since,
    }));
  }

  async archives(
    ids: readonly WorkingCopyArchiveId[],
  ): Promise<readonly WorkingCopyArchive[]> {
    const wanted = [...new Set(ids.map((each) => each.value))];

    if (wanted.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select()
      .from(workingCopyArchive)
      .where(inArray(workingCopyArchive.id, wanted));

    return rows.map(toArchive);
  }

  async newestCompletedOfTeam(
    team: TeamId,
    owner: string,
  ): Promise<RunId | null> {
    const row = firstOf(
      await this.context.db
        .select({ id: run.id })
        .from(run)
        .where(
          and(
            eq(run.teamId, team.value),
            eq(run.requesterOwner, owner),
            eq(run.state, 'completed'),
          ),
        )
        .orderBy(desc(run.createdAt), desc(run.id))
        .limit(1),
    );

    return row ? RunId.of(row.id) : null;
  }

  async lastToLeave(
    workspace: WorkspaceId,
    key: WorkingCopyKey,
    before: Date,
    other: RunId,
  ): Promise<RunId | null> {
    const row = firstOf(
      await this.context.db
        .select({ id: run.id })
        .from(run)
        .where(
          and(
            eq(run.workspaceId, workspace.value),
            eq(run.workingCopyKey, key.value),
            eq(run.actsBeyondItself, true),
            isNotNull(run.endedAt),
            lte(run.endedAt, before),
            ne(run.id, other.value),
          ),
        )
        .orderBy(desc(run.endedAt), desc(run.id))
        .limit(1),
    );

    return row ? RunId.of(row.id) : null;
  }

  async newestArchiveOf(runId: RunId): Promise<WorkingCopyArchive | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(workingCopyArchive)
        .where(
          and(
            eq(workingCopyArchive.grantedToRunId, runId.value),
            isNotNull(workingCopyArchive.completedAt),
          ),
        )
        .orderBy(desc(workingCopyArchive.completedAt))
        .limit(1),
    );

    return row ? toArchive(row) : null;
  }

  async turnsSuspendedBefore(
    owner: RequesterOwner,
    turn: RunTurnState,
    before: Date,
    after: { readonly suspendedAt: Date; readonly id: RunId } | null,
    max: number,
  ): Promise<readonly Run[]> {
    const rows = await this.selected()
      .where(
        and(
          eq(run.turn, turn),
          eq(run.requesterOwner, owner.value),
          lt(run.suspendedAt, before),
          after
            ? or(
                gt(run.suspendedAt, after.suspendedAt),
                and(
                  eq(run.suspendedAt, after.suspendedAt),
                  gt(run.id, after.id.value),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(run.suspendedAt), asc(run.id))
      .limit(max);

    return rows.map(toRun);
  }

  private selected() {
    return this.context.db.select({ run }).from(run);
  }
}
