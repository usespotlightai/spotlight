import type { RecordMissedReviews } from '@maintenance/application/services/record-missed-reviews.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import { BackgroundWork } from '@platform/workers/background-work';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const TRY_EVERY_MS = 60_000;

// A review that keeps failing, as one whose workspace lost GitHub, waits twice as long each pass, up to an hour.
const MOST_TICKS_WAITED = 59;

// Records the reviews missed before R11-P3-3 once per start, on the leader; a pass with a review it could not record tries again later.
@Injectable()
export class RecordMissedReviewsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;
  #done = false;
  #failedPasses = 0;
  #ticksToWait = 0;

  constructor(
    private readonly recording: RecordMissedReviews,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(TRY_EVERY_MS)
  async tick(): Promise<void> {
    if (
      this.#done ||
      this.#ticking ||
      this.#stopped ||
      !this.leadership.held()
    ) {
      return;
    }

    if (this.#ticksToWait > 0) {
      this.#ticksToWait -= 1;
      return;
    }

    this.#ticking = BackgroundWork.run(() => this.recording.recordMissed())
      .then(({ failed }) => {
        this.#done = failed === 0;

        if (!this.#done) {
          this.#waitLonger();
        }
      })
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Recording reviews missed before R11-P3-3',
        );
        this.#waitLonger();
      });
    await this.#ticking;
    this.#ticking = null;
  }

  #waitLonger(): void {
    this.#failedPasses += 1;
    this.#ticksToWait = Math.min(
      2 ** this.#failedPasses - 1,
      MOST_TICKS_WAITED,
    );
  }
}
