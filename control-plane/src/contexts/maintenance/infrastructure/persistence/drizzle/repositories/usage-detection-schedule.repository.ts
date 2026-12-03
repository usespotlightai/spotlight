import { UsageDetectionSchedule } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { UsageDetectionScheduleVersionConflictError } from '@maintenance/domain/exceptions/usage-detection-schedule-version-conflict.error';
import type { UsageDetectionScheduleRepository } from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import { usageDetectionSchedule } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';

type ScheduleRow = typeof usageDetectionSchedule.$inferSelect;

const scheduleOf = (row: ScheduleRow): UsageDetectionSchedule =>
  UsageDetectionSchedule.rehydrate({
    lineId: LineId.of(row.lineId),
    sweepDueAt: row.sweepDueAt,
    digestedAt: row.digestedAt,
    job: PendingJob.rehydrate({
      attempts: row.jobAttempts,
      nextAttemptAt: row.jobDueAt,
      waitingSince: row.waitingSince,
    }),
    version: row.version,
  });

const columnsOf = (schedule: UsageDetectionSchedule) => ({
  sweepDueAt: schedule.sweepDueAt,
  digestedAt: schedule.digestedAt,
  dueAt: schedule.dueAt,
  jobAttempts: schedule.job.attempts,
  jobDueAt: schedule.job.nextAttemptAt,
  waitingSince: schedule.job.waitingSince,
});

@Injectable()
export class DrizzleUsageDetectionScheduleRepository implements UsageDetectionScheduleRepository {
  constructor(private readonly context: DrizzleContext) {}

  async ofLine(lineId: LineId): Promise<UsageDetectionSchedule | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(usageDetectionSchedule)
        .where(eq(usageDetectionSchedule.lineId, lineId.value)),
    );

    return row ? scheduleOf(row) : null;
  }

  async lineIds(): Promise<LineId[]> {
    const rows = await this.context.db
      .select({ lineId: usageDetectionSchedule.lineId })
      .from(usageDetectionSchedule);

    return rows.map((each) => LineId.of(each.lineId));
  }

  async add(added: UsageDetectionSchedule): Promise<void> {
    await this.context.db
      .insert(usageDetectionSchedule)
      .values({
        lineId: added.lineId.value,
        version: added.version,
        ...columnsOf(added),
      })
      .onConflictDoNothing({ target: usageDetectionSchedule.lineId });
  }

  async save(saved: UsageDetectionSchedule): Promise<void> {
    const written = await this.context.db
      .update(usageDetectionSchedule)
      .set({ version: saved.version + 1, ...columnsOf(saved) })
      .where(
        and(
          eq(usageDetectionSchedule.lineId, saved.lineId.value),
          eq(usageDetectionSchedule.version, saved.version),
        ),
      )
      .returning({ lineId: usageDetectionSchedule.lineId });

    if (written.length === 0) {
      throw new UsageDetectionScheduleVersionConflictError();
    }
  }

  async remove(removed: UsageDetectionSchedule): Promise<void> {
    await this.context.db
      .delete(usageDetectionSchedule)
      .where(
        and(
          eq(usageDetectionSchedule.lineId, removed.lineId.value),
          eq(usageDetectionSchedule.version, removed.version),
        ),
      );
  }

  async nextDue(now: Date): Promise<UsageDetectionSchedule | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(usageDetectionSchedule)
        .where(
          and(
            lte(usageDetectionSchedule.dueAt, now),
            or(
              isNull(usageDetectionSchedule.jobDueAt),
              lte(usageDetectionSchedule.jobDueAt, now),
            ),
          ),
        )
        .orderBy(asc(usageDetectionSchedule.dueAt))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? scheduleOf(row) : null;
  }
}
