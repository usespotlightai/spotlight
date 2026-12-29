import { TaskGrouping } from '@maintenance/domain/aggregates/task-grouping.aggregate';
import { TaskGroupingVersionConflictError } from '@maintenance/domain/exceptions/task-grouping-version-conflict.error';
import type { TaskGroupingRepository } from '@maintenance/domain/repositories/task-grouping.repository';
import { taskGrouping } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, count, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';

type Row = typeof taskGrouping.$inferSelect;

const groupingOf = (row: Row): TaskGrouping =>
  TaskGrouping.rehydrate({
    taskId: TaskId.of(row.taskId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    lineId: LineId.of(row.lineId),
    round: row.round,
    decided: row.decided,
    pending: row.pending,
    job: PendingJob.rehydrate({
      attempts: row.jobAttempts,
      nextAttemptAt: row.jobDueAt,
      waitingSince: row.waitingSince,
    }),
    version: row.version,
  });

const columnsOf = (grouping: TaskGrouping) => ({
  workspaceId: grouping.workspaceId.value,
  teamId: grouping.teamId.value,
  lineId: grouping.lineId.value,
  round: grouping.round,
  decided: grouping.isDecided,
  pending: grouping.pending,
  jobAttempts: grouping.job.attempts,
  jobDueAt: grouping.job.nextAttemptAt,
  waitingSince: grouping.job.waitingSince,
});

@Injectable()
export class DrizzleTaskGroupingRepository implements TaskGroupingRepository {
  constructor(private readonly context: DrizzleContext) {}

  async ofTask(taskId: TaskId): Promise<TaskGrouping | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(taskGrouping)
        .where(eq(taskGrouping.taskId, taskId.value)),
    );

    return row ? groupingOf(row) : null;
  }

  async ofTaskLocked(taskId: TaskId): Promise<TaskGrouping | null> {
    const found = await this.rowLocked(taskId);

    if (found) {
      return found;
    }

    // There is no row to lock yet: whoever starts the grouping and whoever records a correction take turns on the task.
    await this.context.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`correction-grouping:${taskId.value}`}, 0))`,
    );

    return this.rowLocked(taskId);
  }

  private async rowLocked(taskId: TaskId): Promise<TaskGrouping | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(taskGrouping)
        .where(eq(taskGrouping.taskId, taskId.value))
        .for('update'),
    );

    return row ? groupingOf(row) : null;
  }

  async nextDue(now: Date): Promise<TaskGrouping | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(taskGrouping)
        .where(
          and(
            eq(taskGrouping.pending, true),
            or(isNull(taskGrouping.jobDueAt), lte(taskGrouping.jobDueAt, now)),
          ),
        )
        .orderBy(asc(taskGrouping.jobDueAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? groupingOf(row) : null;
  }

  async ofLine(lineId: LineId): Promise<TaskGrouping[]> {
    const rows = await this.context.db
      .select()
      .from(taskGrouping)
      .where(eq(taskGrouping.lineId, lineId.value));

    return rows.map(groupingOf);
  }

  async ofTeam(teamId: TeamId): Promise<TaskGrouping[]> {
    const rows = await this.context.db
      .select()
      .from(taskGrouping)
      .where(eq(taskGrouping.teamId, teamId.value));

    return rows.map(groupingOf);
  }

  async heldFrom(teamId: TeamId, at: Date): Promise<number> {
    const rows = await this.context.db
      .select({ held: count() })
      .from(taskGrouping)
      .where(
        and(
          eq(taskGrouping.teamId, teamId.value),
          eq(taskGrouping.pending, true),
          gte(taskGrouping.jobDueAt, at),
        ),
      );

    return firstOf(rows)?.held ?? 0;
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<TaskGrouping[]> {
    const rows = await this.context.db
      .select()
      .from(taskGrouping)
      .where(eq(taskGrouping.workspaceId, workspaceId.value));

    return rows.map(groupingOf);
  }

  async add(added: TaskGrouping): Promise<void> {
    const written = await this.context.db
      .insert(taskGrouping)
      .values({
        taskId: added.taskId.value,
        ...columnsOf(added),
        version: added.version,
      })
      .onConflictDoNothing()
      .returning({ taskId: taskGrouping.taskId });

    if (written.length === 0) {
      throw new TaskGroupingVersionConflictError();
    }
  }

  async save(saved: TaskGrouping): Promise<void> {
    const written = await this.context.db
      .update(taskGrouping)
      .set({ ...columnsOf(saved), version: saved.version + 1 })
      .where(
        and(
          eq(taskGrouping.taskId, saved.taskId.value),
          eq(taskGrouping.version, saved.version),
        ),
      )
      .returning({ taskId: taskGrouping.taskId });

    if (written.length === 0) {
      throw new TaskGroupingVersionConflictError();
    }
  }

  async remove(removed: TaskGrouping): Promise<void> {
    const gone = await this.context.db
      .delete(taskGrouping)
      .where(
        and(
          eq(taskGrouping.taskId, removed.taskId.value),
          eq(taskGrouping.version, removed.version),
        ),
      )
      .returning({ taskId: taskGrouping.taskId });

    if (gone.length === 0) {
      throw new TaskGroupingVersionConflictError();
    }
  }
}
