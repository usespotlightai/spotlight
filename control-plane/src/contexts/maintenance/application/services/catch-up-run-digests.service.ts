import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { RunAttempt } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';
import { itemAt } from '@shared-kernel/domain/item-at';

const PAGE = 100;

const MINUTE_MS = 60 * 1000;

// How long after each failure an attempt is tried again. After the last, the next start tries it.
const TRIED_AGAIN_AFTER_MS = [MINUTE_MS, 10 * MINUTE_MS, 60 * MINUTE_MS];

interface Failed {
  readonly attempt: RunAttempt;
  readonly failures: number;
  // How often an outage stopped it. No failure of its own, so it is tried without end, but ever later.
  readonly stops: number;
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

  readonly #startedAt: Date;

  constructor(
    private readonly digesting: DigestRuns,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {
    this.#startedAt = clock.now();
  }

  async processDue(stopping?: AbortSignal): Promise<void> {
    const state = this.#state ?? {
      kind: 'reading',
      until: this.#startedAt,
      after: null,
    };
    this.#state = state;

    if (state.kind === 'reading') {
      await this.readPage(state, stopping);
    }

    await this.tryFailedAgain(stopping);
  }

  private async readPage(
    { until, after }: Extract<CatchUp, { kind: 'reading' }>,
    stopping?: AbortSignal,
  ): Promise<void> {
    const page = await this.digesting.page({
      after,
      limit: PAGE,
      until,
      except: this.#failed.map((each) => each.attempt),
      stopping,
    });

    // Cut short: the next start reads again from the beginning, and passes over what has its digest.
    if (stopping?.aborted) {
      return;
    }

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

  private async tryFailedAgain(stopping?: AbortSignal): Promise<void> {
    const now = this.clock.now().getTime();
    const due = this.#failed
      .filter((each) => each.dueAt.getTime() <= now)
      .slice(0, PAGE);

    for (const each of due) {
      if (stopping?.aborted) {
        return;
      }

      const kept = await this.digesting
        .triedAgain(each.attempt)
        .catch((error: unknown) => {
          // Not counted, but behind the others, so that it cannot stop them each time.
          this.#failed = [
            ...this.#failed.filter((other) => other !== each),
            {
              ...each,
              stops: each.stops + 1,
              dueAt: new Date(
                now +
                  (itemAt(TRIED_AGAIN_AFTER_MS, each.stops) ?? 60 * MINUTE_MS),
              ),
            },
          ];
          throw error;
        });

      this.#failed = [
        ...this.#failed.filter((other) => other !== each),
        ...(kept ? [] : this.waiting(each.attempt, each.failures + 1)),
      ];
    }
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
        stops: 0,
        dueAt: new Date(this.clock.now().getTime() + afterMs),
      },
    ];
  }
}
