import {
  type RunAttempt,
  type RunDigest,
  runDigestKeyOf,
  type StoredRunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { RunDigestVersionConflictError } from '@maintenance/domain/exceptions/run-digest-version-conflict.error';
import type { RunDigestRepository } from '@maintenance/domain/repositories/run-digest.repository';
import {
  rowOfRunDigest,
  storedRunDigestOfRow,
} from '@maintenance/infrastructure/persistence/drizzle/mappers/run-digest.mapper';
import { runDigest } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, inArray, lt, type SQL } from 'drizzle-orm';

const STORED = {
  runId: runDigest.runId,
  attempt: runDigest.attempt,
  state: runDigest.state,
  shape: runDigest.shape,
  version: runDigest.version,
};

@Injectable()
export class DrizzleRunDigestRepository implements RunDigestRepository {
  constructor(private readonly context: DrizzleContext) {}

  async add(digest: RunDigest): Promise<void> {
    await this.context.db
      .insert(runDigest)
      .values(rowOfRunDigest(digest))
      .onConflictDoNothing({ target: [runDigest.runId, runDigest.attempt] });
  }

  async save(digest: RunDigest): Promise<void> {
    const { runId, attempt, version, ...row } = rowOfRunDigest(digest);
    const written = await this.context.db
      .update(runDigest)
      .set({ ...row, version: version + 1 })
      .where(
        and(
          eq(runDigest.runId, runId),
          eq(runDigest.attempt, attempt),
          eq(runDigest.version, version),
        ),
      )
      .returning({ runId: runDigest.runId });

    if (written.length === 0) {
      throw new RunDigestVersionConflictError();
    }
  }

  async storedOf(
    attempts: readonly RunAttempt[],
  ): Promise<ReadonlyMap<string, StoredRunDigest>> {
    const runIds = [...new Set(attempts.map((each) => each.runId.value))];

    if (runIds.length === 0) {
      return new Map();
    }

    const wanted = new Set(
      attempts.map((each) => runDigestKeyOf(each.runId, each.attempt)),
    );
    const rows = await this.context.db
      .select(STORED)
      .from(runDigest)
      .where(inArray(runDigest.runId, runIds));

    return new Map(
      rows
        .map(storedRunDigestOfRow)
        .map(
          (each) => [runDigestKeyOf(each.runId, each.attempt), each] as const,
        )
        .filter(([key]) => wanted.has(key)),
    );
  }

  async recordedBefore(cutoff: Date, max: number): Promise<StoredRunDigest[]> {
    const rows = await this.context.db
      .select(STORED)
      .from(runDigest)
      .where(lt(runDigest.recordedAt, cutoff))
      .orderBy(asc(runDigest.recordedAt))
      .limit(max);

    return rows.map(storedRunDigestOfRow);
  }

  ofTask(taskId: TaskId): Promise<StoredRunDigest[]> {
    return this.storedWhere(eq(runDigest.taskId, taskId.value));
  }

  ofTeam(teamId: TeamId): Promise<StoredRunDigest[]> {
    return this.storedWhere(eq(runDigest.teamId, teamId.value));
  }

  ofWorkspace(workspaceId: WorkspaceId): Promise<StoredRunDigest[]> {
    return this.storedWhere(eq(runDigest.workspaceId, workspaceId.value));
  }

  async remove(removed: StoredRunDigest): Promise<void> {
    const gone = await this.context.db
      .delete(runDigest)
      .where(
        and(
          eq(runDigest.runId, removed.runId.value),
          eq(runDigest.attempt, removed.attempt),
          eq(runDigest.version, removed.version),
        ),
      )
      .returning({ runId: runDigest.runId });

    if (gone.length === 0) {
      throw new RunDigestVersionConflictError();
    }
  }

  private async storedWhere(where: SQL): Promise<StoredRunDigest[]> {
    const rows = await this.context.db
      .select(STORED)
      .from(runDigest)
      .where(where);

    return rows.map(storedRunDigestOfRow);
  }
}
