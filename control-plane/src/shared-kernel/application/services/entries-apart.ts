import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type {
  ErrorAbout,
  ErrorReportsPort,
} from '@shared-kernel/application/ports/error-reports.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { OutagesPort } from '@shared-kernel/application/ports/outages.port';
import { StopsAtOne } from '@shared-kernel/application/services/stops-at-one';
import { itemAt } from '@shared-kernel/domain/item-at';

const MINUTE_MS = 60_000;

const LONGEST_REST_MS = 60 * MINUTE_MS;

// How long an entry rests after each failure in a row; after the last, always the longest.
const RESTS_MS = [MINUTE_MS, 10 * MINUTE_MS, LONGEST_REST_MS];

// An entry nobody asked for so long after its rest is gone, so its failures are forgotten.
const FORGOTTEN_AFTER_MS = 24 * 60 * MINUTE_MS;

export interface Entry {
  readonly key: string;
  readonly about?: Omit<ErrorAbout, 'source'>;
  // What else the log says of it.
  readonly named?: Readonly<Record<string, unknown>>;
  // A failure to be expected now and then, as a service that does not answer: a warning in the log, and no report.
  readonly expects?: (error: unknown) => boolean;
  // However long its rest would be, it is tried once more at this time.
  readonly triedAgainBy?: Date;
}

export interface Resting {
  // The longest that an entry rests after a failure, when an hour is too long for the job.
  readonly longestMs?: number;
}

export type Worked<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'failed' }
  | { readonly kind: 'resting' };

interface Rest {
  readonly failures: number;
  readonly until: number;
}

/**
 * Works through the entries of one background job so that none holds up the others: one that fails is logged and reported, rests, and is tried again later. An outage of what all work needs, as the database or the key service, is no entry's own failure: it is thrown, and ends the pass.
 *
 * What an entry changes belongs in a transaction of its own, begun inside its work. A job that reads its entries a page at a time leaves out those that rest, or they would fill the page.
 */
export class EntriesApart {
  readonly #rests = new Map<string, Rest>();

  readonly #stops = new StopsAtOne();

  constructor(
    private readonly job: string,
    private readonly outages: OutagesPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
    private readonly longestMs = LONGEST_REST_MS,
  ) {}

  async work<T>(entry: Entry, work: () => Promise<T>): Promise<Worked<T>> {
    if (this.rests(entry.key)) {
      return { kind: 'resting' };
    }

    try {
      const value = await work();

      this.answered(entry.key);
      return { kind: 'done', value };
    } catch (error) {
      if (this.outages.isOutage(error) && !this.bringsItAbout(entry.key)) {
        throw error;
      }

      this.failed(entry, error);
      return { kind: 'failed' };
    }
  }

  /** Leaves an entry out until then, or as long as a failure would, for a reason that is no fault to log. */
  rest(key: string, until?: Date): void {
    this.forgetGone();

    const failures = (this.#rests.get(key)?.failures ?? 0) + (until ? 0 : 1);

    this.#rests.set(key, {
      failures,
      until:
        until?.getTime() ??
        this.now() +
          Math.min(
            itemAt(RESTS_MS, failures - 1) ?? LONGEST_REST_MS,
            this.longestMs,
          ),
    });
  }

  /** An entry that was left out works again, so its next failure counts as its first. */
  answered(key: string): void {
    this.#rests.delete(key);
    this.#stops.passed(key);
  }

  rests(key: string): boolean {
    return (this.#rests.get(key)?.until ?? 0) > this.now();
  }

  /** Whether the entry's last try failed, so its next may as well. */
  failedLast(key: string): boolean {
    return (this.#rests.get(key)?.failures ?? 0) > 0;
  }

  resting(): readonly string[] {
    const now = this.now();

    return [...this.#rests]
      .filter(([, rest]) => rest.until > now)
      .map(([key]) => key);
  }

  // One that failed before is not trusted again to stop the others. If there is an outage, the next entry says so.
  private bringsItAbout(key: string): boolean {
    return this.failedLast(key) || this.#stops.tooOftenAt(key);
  }

  private failed(entry: Entry, error: unknown): void {
    this.rest(entry.key);
    this.wakeBy(entry);

    const failures = this.#rests.get(entry.key)?.failures;

    const fields = {
      ...entry.about,
      ...entry.named,
      entry: entry.key,
      failures,
      err: error,
    };
    const message = `${this.job}: one entry failed and is tried again later; the others go on`;

    if (entry.expects?.(error)) {
      this.logger.warn(fields, message);
      return;
    }

    this.logger.error(fields, message);

    // Told once, not again with each try.
    if (failures === 1) {
      this.reports.report(error, { source: this.job, ...entry.about });
    }
  }

  private wakeBy({ key, triedAgainBy }: Entry): void {
    const rest = this.#rests.get(key);
    const by = triedAgainBy?.getTime() ?? 0;

    if (rest && by > this.now() && by < rest.until) {
      this.#rests.set(key, { ...rest, until: by });
    }
  }

  private forgetGone(): void {
    const before = this.now() - FORGOTTEN_AFTER_MS;

    for (const [key, rest] of this.#rests) {
      if (rest.until < before) {
        this.#rests.delete(key);
      }
    }
  }

  private now(): number {
    return this.clock.now().getTime();
  }
}

export const ENTRIES_APART = Symbol('ENTRIES_APART');

/** Gives each background job the keeping of its own entries. */
export class EntriesApartOf {
  constructor(
    private readonly outages: OutagesPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly reports: ErrorReportsPort,
  ) {}

  job(name: string, { longestMs }: Resting = {}): EntriesApart {
    return new EntriesApart(
      name,
      this.outages,
      this.clock,
      this.logger,
      this.reports,
      longestMs,
    );
  }
}
