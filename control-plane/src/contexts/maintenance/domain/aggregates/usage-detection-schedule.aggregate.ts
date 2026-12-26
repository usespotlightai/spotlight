import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';

// The safety net: every detector of a line looks at its runs this often, whatever events were missed.
export const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

// How long after a run of the line is digested the digest detectors look, so that the runs digested meanwhile are read together.
export const DIGESTS_SETTLE_MS = 2 * 60 * 1000;

export type UsageDetectionScope = 'sweep' | 'digests';

interface ScheduleFields {
  readonly lineId: LineId;
  readonly sweepDueAt: Date;
  // The first run digested since the digest detectors last looked, or null.
  readonly digestedAt: Date | null;
  readonly job: PendingJob;
  readonly version: number;
}

// When usage pattern detection next looks at the runs of a line. Kept in the database, so that a restart neither resets nor skips it.
export class UsageDetectionSchedule implements HasPendingJob<UsageDetectionSchedule> {
  private constructor(private readonly s: ScheduleFields) {}

  // A line not swept yet is swept at once.
  static first(lineId: LineId, now: Date): UsageDetectionSchedule {
    return new UsageDetectionSchedule({
      lineId,
      sweepDueAt: now,
      digestedAt: null,
      job: PendingJob.fresh(),
      version: 0,
    });
  }

  static rehydrate(fields: ScheduleFields): UsageDetectionSchedule {
    if (fields.version < 0) {
      throw new InconsistentStateError(
        'usage detection schedule',
        'has a negative version',
      );
    }

    return new UsageDetectionSchedule(fields);
  }

  get lineId(): LineId {
    return this.s.lineId;
  }

  get sweepDueAt(): Date {
    return this.s.sweepDueAt;
  }

  get digestedAt(): Date | null {
    return this.s.digestedAt;
  }

  get digestsDueAt(): Date | null {
    const { digestedAt } = this.s;

    return digestedAt && new Date(digestedAt.getTime() + DIGESTS_SETTLE_MS);
  }

  // The earlier of the next sweep and the next look of the digest detectors.
  get dueAt(): Date {
    const digests = this.digestsDueAt;

    return digests && digests < this.s.sweepDueAt ? digests : this.s.sweepDueAt;
  }

  get job(): PendingJob {
    return this.s.job;
  }

  get version(): number {
    return this.s.version;
  }

  get hasPendingJob(): boolean {
    return this.s.job.attempts > 0;
  }

  get jobExhausted(): boolean {
    return this.s.job.exhausted;
  }

  isDue(now: Date): boolean {
    return this.dueAt <= now && this.s.job.isDue(now);
  }

  // What a look now covers: every detector once the sweep is due, else the digest detectors.
  scopeAt(now: Date): UsageDetectionScope {
    return this.s.sweepDueAt <= now ? 'sweep' : 'digests';
  }

  // A run of the line was digested: the digest detectors look once the runs digested meanwhile settled, unless a look is due by then anyway.
  // While a look may be running, the run is noted as digested now, so that the look keeps it for the next one.
  digested(now: Date): UsageDetectionSchedule {
    const settled = new Date(now.getTime() + DIGESTS_SETTLE_MS);
    const { digestedAt, sweepDueAt } = this.s;

    if (!this.hasPendingJob && (digestedAt !== null || sweepDueAt <= settled)) {
      return this;
    }

    return this.with({ digestedAt: now });
  }

  // While a look may be running, the sweep is asked for now, so that the look keeps it for the next one.
  sweepAsked(now: Date): UsageDetectionSchedule {
    return !this.hasPendingJob && this.s.sweepDueAt <= now
      ? this
      : this.with({ sweepDueAt: now });
  }

  // It looked, starting at startedAt. A sweep asked for or a run digested since then is kept for the next look.
  looked(
    scope: UsageDetectionScope,
    startedAt: Date,
    now: Date,
  ): UsageDetectionSchedule {
    const { sweepDueAt, digestedAt } = this.s;

    return this.with({
      sweepDueAt:
        scope === 'sweep' && sweepDueAt <= startedAt
          ? new Date(now.getTime() + SWEEP_EVERY_MS)
          : sweepDueAt,
      digestedAt: digestedAt && digestedAt > startedAt ? digestedAt : null,
      job: PendingJob.fresh(),
    });
  }

  leaseJob(now: Date): UsageDetectionSchedule {
    if (!this.isDue(now) || this.s.job.exhausted) {
      throw new InconsistentStateError(
        'usage detection schedule',
        'is leased while it is not due',
      );
    }

    return this.with({ job: this.s.job.lease(now) });
  }

  scheduleRetry(now: Date): UsageDetectionSchedule {
    return this.with({ job: this.s.job.scheduleRetry(now) });
  }

  waitJob(now: Date): UsageDetectionSchedule {
    return this.hasPendingJob ? this.with({ job: this.s.job.wait(now) }) : this;
  }

  // A look that kept failing waits for the next sweep.
  deadLetter(now: Date): UsageDetectionSchedule {
    return this.with({
      sweepDueAt: new Date(now.getTime() + SWEEP_EVERY_MS),
      digestedAt: null,
      job: PendingJob.fresh(),
    });
  }

  private with(change: Partial<ScheduleFields>): UsageDetectionSchedule {
    return new UsageDetectionSchedule({ ...this.s, ...change });
  }
}
