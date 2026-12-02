import type { DigestRuns } from '@maintenance/application/services/digest-runs.service';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const PAGE = 100;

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

  #digested = 0;

  readonly #startedAt: Date;

  constructor(
    private readonly digesting: DigestRuns,
    clock: ClockPort,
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

    if (state.kind === 'done') {
      return;
    }

    const { until } = state;
    const page = await this.digesting.page({
      after: state.after,
      limit: PAGE,
      until,
    });
    this.#digested += page.digested + page.unreadable + page.undigestible;

    if (page.next !== null) {
      this.#state = { kind: 'reading', until, after: page.next };
      return;
    }

    this.#state = { kind: 'done' };

    if (this.#digested > 0) {
      this.logger.info(
        { digested: this.#digested },
        'Digested the run attempts recorded before this start that had no current digest',
      );
    }
  }
}
