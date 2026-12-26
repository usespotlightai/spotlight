import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { StoredLinesPort } from '@maintenance/application/ports/stored-lines.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { UsageDetectionSchedule } from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { UsageDetectionScheduleVersionConflictError } from '@maintenance/domain/exceptions/usage-detection-schedule-version-conflict.error';
import type { UsageDetectionScheduleRepository } from '@maintenance/domain/repositories/usage-detection-schedule.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { ErrorReportsPort } from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { JobLoop } from '@shared-kernel/application/services/job-loop';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// How often it looks for lines with no schedule yet, and for schedules of lines that are gone.
const LINES_CHECKED_EVERY_MS = 10 * 60 * 1000;

const MAX_LINES_AT_ONCE = 1;

const MAX_SAVE_ATTEMPTS = 3;

// When usage pattern detection looks at each line: a sweep of every detector on a schedule kept in the database, and the digest detectors soon after a run of the line is digested.
export class UsageDetectionSchedules implements PendingJobsPort {
  readonly name = 'Usage pattern detection';

  readonly #loop: JobLoop<UsageDetectionSchedule, LineId>;

  #linesCheckedAt: Date | null = null;

  constructor(
    private readonly schedules: UsageDetectionScheduleRepository,
    private readonly detection: DetectUsagePatterns,
    private readonly lines: LinesPort,
    private readonly storedLines: StoredLinesPort,
    private readonly trails: RunTrailsPort,
    private readonly work: WorkPort,
    private readonly clock: ClockPort,
    transaction: TransactionPort,
    logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    telemetry: TelemetryPort,
  ) {
    this.#loop = new JobLoop<UsageDetectionSchedule, LineId>(
      {
        name: this.name,
        batchSize: MAX_LINES_AT_ONCE,
        due: (now) => this.schedules.nextDue(now),
        find: (lineId) => this.schedules.ofLine(lineId),
        save: (schedule) => this.schedules.save(schedule),
        keyOf: (schedule) => schedule.lineId,
        ids: () => ({}),
        about: (schedule) => ({
          lineId: schedule.lineId.value,
          attempts: schedule.job.attempts,
        }),
        process: (schedule) => this.looked(schedule),
        stale: (error) =>
          error instanceof UsageDetectionScheduleVersionConflictError,
      },
      transaction,
      clock,
      logger,
      reports,
      telemetry,
    );
  }

  async processDue(): Promise<void> {
    await this.linesChecked().catch((error: unknown) =>
      this.reports.report(error, { source: this.name }),
    );
    await this.#loop.processDue();
  }

  idle(): Promise<void> {
    return this.#loop.idle();
  }

  // A run attempt of a task was digested: the digest detectors look at its line once the runs digested meanwhile settled.
  async digested(runId: RunId, attempt: number): Promise<void> {
    const recorded = await this.trails.recordedAttemptOf(runId, attempt);
    const task = recorded && (await this.work.task(recorded.taskId));

    if (task) {
      await this.changed(task.lineId, (schedule, now) =>
        schedule.digested(now),
      );
    }
  }

  // A person asked for a sweep of the line now; it runs within seconds.
  async sweepAsked(lineId: LineId): Promise<UsageDetectionSchedule> {
    return this.changed(lineId, (schedule, now) => schedule.sweepAsked(now));
  }

  private async looked(
    schedule: UsageDetectionSchedule,
  ): Promise<UsageDetectionSchedule> {
    const startedAt = this.clock.now();
    const scope = schedule.scopeAt(startedAt);
    const line = await this.lines.line(schedule.lineId);

    if (line) {
      await this.detection.detected(line, scope);
    }

    const latest = (await this.schedules.ofLine(schedule.lineId)) ?? schedule;

    return latest.looked(scope, startedAt, this.clock.now());
  }

  private async changed(
    lineId: LineId,
    change: (
      schedule: UsageDetectionSchedule,
      now: Date,
    ) => UsageDetectionSchedule,
  ): Promise<UsageDetectionSchedule> {
    for (let attempt = 1; ; attempt += 1) {
      const now = this.clock.now();
      const found = await this.schedules.ofLine(lineId);
      const schedule = found ?? UsageDetectionSchedule.first(lineId, now);

      if (!found) {
        await this.schedules.add(schedule);

        return schedule;
      }

      const next = change(schedule, now);

      if (next === schedule) {
        return schedule;
      }

      try {
        await this.schedules.save(next);

        return next;
      } catch (error) {
        if (
          !(error instanceof UsageDetectionScheduleVersionConflictError) ||
          attempt >= MAX_SAVE_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  // A line with no schedule is swept at once; the schedule of a line that is gone goes. A line that cannot be read back is not gone.
  private async linesChecked(): Promise<void> {
    const now = this.clock.now();

    if (
      this.#linesCheckedAt &&
      now.getTime() - this.#linesCheckedAt.getTime() < LINES_CHECKED_EVERY_MS
    ) {
      return;
    }

    this.#linesCheckedAt = now;

    const lines = await this.lines.all();
    const scheduled = await this.schedules.lineIds();

    for (const line of lines) {
      if (!scheduled.some((each) => each.equals(line.id))) {
        await this.schedules.add(UsageDetectionSchedule.first(line.id, now));
      }
    }

    const missing = scheduled.filter(
      (lineId) => !lines.some((each) => each.id.equals(lineId)),
    );
    const stored = await this.storedLines.among(missing);

    for (const lineId of missing) {
      const gone = stored.some((each) => each.equals(lineId))
        ? null
        : await this.schedules.ofLine(lineId);

      if (gone !== null) {
        await this.schedules.remove(gone);
      }
    }
  }
}
