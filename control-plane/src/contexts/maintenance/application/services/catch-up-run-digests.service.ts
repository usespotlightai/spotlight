import { DigestingStoppedError } from '@maintenance/application/errors/digesting-stopped.error';
import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import {
  type RunAttempt,
  runDigestKeyOf,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { itemAt } from '@shared-kernel/domain/item-at';

const PAGE = 100;

const MINUTE_MS = 60 * 1000;

// How long after each failure an attempt is tried again. After the last, the next start tries it.
const TRIED_AGAIN_AFTER_MS = [MINUTE_MS, 10 * MINUTE_MS, 60 * MINUTE_MS];

// A database that is down stops at any attempt. One attempt that stops the page so often in a row may bring the outage about, as by asking for more memory than there is, so the others go first. It waits as a failed one does, and nothing is lost if the database was down after all.
const STOPS_AT_ONE = 5;

interface Failed {
  readonly attempt: RunAttempt;
  readonly failures: number;
  readonly dueAt: Date;
}

type CatchUp =
  | {
      readonly kind: 'reading';
      readonly until: Date;
      readonly after: string | null;
    }
  | { readonly kind: 'done' };

export class CatchUpRunDigests implements PendingJobsPort {
  readonly name = 'Run digest catch-up';

  #state: CatchUp | null = null;

  #counts = { digested: 0, unreadable: 0, undigestible: 0, failed: 0 };

  #failed: readonly Failed[] = [];

  #stopped: { readonly at: string; readonly times: number } | null = null;

  readonly #startedAt: Date;

  constructor(
    private readonly digesting: DigestRuns,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {
    this.#startedAt = clock.now();
  }

  async processDue(): Promise<void> {
    const state = this.#state ?? {
      kind: 'reading',
      until: this.#startedAt,
      after: null,
    };
    this.#state = state;

    if (state.kind === 'reading') {
      await this.readPage(state);
    }

    await this.tryFailedAgain();
  }

  private async readPage({
    until,
    after,
  }: Extract<CatchUp, { kind: 'reading' }>): Promise<void> {
    const page = await this.digesting
      .page({
        after,
        limit: PAGE,
        until,
        except: this.#failed.map((each) => each.attempt),
      })
      .catch((error: unknown) => {
        this.stoppedBy(error);
        throw error;
      });
    this.#counts = {
      digested: this.#counts.digested + page.digested,
      unreadable: this.#counts.unreadable + page.unreadable,
      undigestible: this.#counts.undigestible + page.undigestible,
      failed: this.#counts.failed + page.failed.length,
    };
    this.#failed = [
      ...this.#failed,
      ...page.failed.flatMap((each) => this.waiting(each, 1)),
    ];

    if (page.next !== null) {
      this.#state = { kind: 'reading', until, after: page.next };
      return;
    }

    this.#state = { kind: 'done' };

    if (Object.values(this.#counts).some((count) => count > 0)) {
      this.logger.info(
        this.#counts,
        'Caught up the run attempts recorded before this start that had no current digest',
      );
    }
  }

  private async tryFailedAgain(): Promise<void> {
    const now = this.clock.now().getTime();
    const due = this.#failed
      .filter((each) => each.dueAt.getTime() <= now)
      .slice(0, PAGE);

    for (const each of due) {
      const kept = await this.digesting
        .triedAgain(each.attempt)
        .catch((error: unknown) => {
          // Not counted, but behind the others, so that it cannot stop them each time.
          this.#failed = [
            ...this.#failed.filter((other) => other !== each),
            { ...each, dueAt: new Date(now + MINUTE_MS) },
          ];
          throw error;
        });

      this.#failed = [
        ...this.#failed.filter((other) => other !== each),
        ...(kept ? [] : this.waiting(each.attempt, each.failures + 1)),
      ];
    }
  }

  private stoppedBy(error: unknown): void {
    if (!(error instanceof DigestingStoppedError)) {
      return;
    }

    const { attempt } = error;
    const at = runDigestKeyOf(attempt.runId, attempt.attempt);
    const times = this.#stopped?.at === at ? this.#stopped.times + 1 : 1;

    if (times < STOPS_AT_ONE) {
      this.#stopped = { at, times };
      return;
    }

    this.#stopped = null;
    this.#counts = { ...this.#counts, failed: this.#counts.failed + 1 };
    this.#failed = [...this.#failed, ...this.waiting(attempt, 1)];
    this.logger.warn(
      { runId: attempt.runId.value, attempt: attempt.attempt, times },
      'Passed over a run attempt that an outage stopped each time',
    );
  }

  private waiting(attempt: RunAttempt, failures: number): readonly Failed[] {
    const afterMs = itemAt(TRIED_AGAIN_AFTER_MS, failures - 1);

    if (afterMs === undefined) {
      this.logger.warn(
        { runId: attempt.runId.value, attempt: attempt.attempt, failures },
        'Stopped trying to digest a run attempt until the next start',
      );
      return [];
    }

    return [
      {
        attempt,
        failures,
        dueAt: new Date(this.clock.now().getTime() + afterMs),
      },
    ];
  }
}
