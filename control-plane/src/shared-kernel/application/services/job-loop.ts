import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  ErrorAbout,
  ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';

type JobIds = Omit<ErrorAbout, 'source'>;

type Outcome = 'processed' | 'stale' | 'retried' | 'dead_lettered';

const JOBS_METRIC = 'spotlight.jobs';

export interface JobSource<Job extends HasPendingJob<Job>, Key> {
  readonly name: string;
  readonly batchSize: number;
  due(now: Date): Promise<Job | null>;
  find(key: Key): Promise<Job | null>;
  // With the job as it was leased, when it stores what processing it did.
  save(job: Job, leased?: Job): Promise<void>;
  keyOf(job: Job): Key;
  ids(job: Job): JobIds;
  about(job: Job): Record<string, unknown>;
  // The job to save, or null when it was saved with what was done for it.
  process(job: Job): Promise<Job | null>;
  // What settles a job that is about to be given up, or null when nothing does. No transaction is open meanwhile.
  lastLook?(job: Job): Promise<Job | null>;
  stale(error: unknown): boolean;
}

interface Leased<Job, Key> {
  readonly key: Key;
  readonly ids: JobIds;
  readonly deadLettered: Job | null;
  // Not leased: it is to be given up, unless a last look settles it.
  readonly lastLookAt: Job | null;
}

export class JobLoop<Job extends HasPendingJob<Job>, Key> {
  readonly #leasing = new Set<Promise<boolean>>();
  readonly #running = new Set<Promise<void>>();

  constructor(
    private readonly source: JobSource<Job, Key>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    private readonly telemetry: TelemetryPort,
  ) {}

  async processDue(): Promise<void> {
    while (this.#running.size < this.source.batchSize) {
      const leasing = this.leasedAndStarted();
      this.#leasing.add(leasing);

      if (!(await leasing.finally(() => this.#leasing.delete(leasing)))) {
        return;
      }
    }
  }

  async idle(): Promise<void> {
    while (this.#leasing.size > 0 || this.#running.size > 0) {
      await Promise.allSettled(this.#leasing);
      await Promise.all(this.#running);
    }
  }

  private async leasedAndStarted(): Promise<boolean> {
    const leased = await this.leaseNext();

    if (leased === null) {
      return false;
    }

    const { lastLookAt } = leased;

    if (lastLookAt) {
      await this.telemetry.inSpan(this.source.name, leased.ids, () =>
        this.settleOrGiveUp(lastLookAt),
      );
      return true;
    }

    if (leased.deadLettered) {
      this.reportInterrupted(leased.deadLettered);
    }

    const running: Promise<void> = this.telemetry
      .inSpan(this.source.name, leased.ids, () => this.run(leased.key))
      .finally(() => this.#running.delete(running));
    this.#running.add(running);

    return true;
  }

  private leaseNext(): Promise<Leased<Job, Key> | null> {
    return this.transaction.inTransaction(async () => {
      const now = this.clock.now();
      const due = await this.source.due(now);

      if (!due) {
        return null;
      }

      const leased = {
        key: this.source.keyOf(due),
        ids: this.source.ids(due),
        deadLettered: null,
        lastLookAt: null,
      };

      if (!due.jobExhausted) {
        await this.source.save(due.leaseJob(now));
        return leased;
      }
      if (this.source.lastLook) {
        return { ...leased, lastLookAt: due };
      }

      await this.deadLetter(due, now);
      return { ...leased, deadLettered: due };
    });
  }

  // Outside the transaction that found the job, which a failed look would end for every other job. Another server that
  // looks at the same time saves the same job, so one of the two is stale.
  private async settleOrGiveUp(due: Job): Promise<void> {
    const settled = await this.lastLook(due);

    try {
      if (settled) {
        await this.source.save(settled);
      } else {
        await this.deadLetter(due, this.clock.now());
      }
    } catch (error) {
      if (!this.source.stale(error)) {
        throw error;
      }
      this.counted('stale');
      return;
    }

    if (settled) {
      this.counted('processed');
    } else {
      this.reportInterrupted(due);
    }
  }

  private async deadLetter(due: Job, now: Date): Promise<void> {
    this.logger.warn(
      this.described(due),
      `${this.source.name}: dead-lettering a job that kept being interrupted`,
    );
    await this.source.save(due.deadLetter(now));
  }

  private reportInterrupted(job: Job): void {
    this.counted('dead_lettered');
    this.reports.report(
      new Error(
        `${this.source.name}: dead-lettered a job that kept being interrupted`,
      ),
      this.aboutError(job),
    );
  }

  private async run(key: Key): Promise<void> {
    let job: Job | null;

    try {
      job = await this.source.find(key);
    } catch (error) {
      this.logger.error(
        { err: error },
        `${this.source.name}: reading a leased job`,
      );
      return;
    }

    if (job?.hasPendingJob) {
      await this.attempt(job);
    }
  }

  private async attempt(job: Job): Promise<void> {
    try {
      const processed = await this.source.process(job);

      if (processed) {
        await this.source.save(processed, job);
      }

      this.counted('processed');
    } catch (error) {
      this.logger.error(
        { ...this.described(job), err: error },
        this.source.name,
      );

      if (this.source.stale(error)) {
        this.counted('stale');
        return;
      }

      const { later, outcome } = await this.retriedOrSettled(
        await this.latest(job),
      );

      await this.source
        .save(later)
        .catch((failure: unknown) =>
          this.logger.error(
            { ...this.described(job), err: failure },
            `${this.source.name}: scheduling a retry`,
          ),
        );

      this.counted(outcome);

      if (outcome === 'dead_lettered') {
        this.reports.report(error, this.aboutError(job));
      }
    }
  }

  private async retriedOrSettled(
    job: Job,
  ): Promise<{ later: Job; outcome: Outcome }> {
    const later = job.scheduleRetry(this.clock.now());

    if (later.hasPendingJob) {
      return { later, outcome: 'retried' };
    }

    const settled = await this.lastLook(job);

    return settled
      ? { later: settled, outcome: 'processed' }
      : { later, outcome: 'dead_lettered' };
  }

  private async lastLook(job: Job): Promise<Job | null> {
    try {
      return (await this.source.lastLook?.(job)) ?? null;
    } catch (error) {
      this.logger.error(
        { ...this.described(job), err: error },
        `${this.source.name}: looking at a job for the last time`,
      );
      return null;
    }
  }

  private async latest(job: Job): Promise<Job> {
    try {
      const found = await this.source.find(this.source.keyOf(job));

      return found?.hasPendingJob ? found : job;
    } catch {
      return job;
    }
  }

  private counted(outcome: Outcome): void {
    this.telemetry.count(JOBS_METRIC, {
      'spotlight.job.source': this.source.name,
      'spotlight.job.outcome': outcome,
    });
  }

  private described(job: Job): Record<string, unknown> {
    return { ...this.source.ids(job), ...this.source.about(job) };
  }

  private aboutError(job: Job): ErrorAbout {
    return { source: this.source.name, ...this.source.ids(job) };
  }
}
