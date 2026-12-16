import type { RecordMissedReviews } from '@maintenance/application/services/record-missed-reviews.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import { BackgroundWork } from '@platform/workers/background-work';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const TRY_EVERY_MS = 60_000;

// Records the reviews missed before R11-P3-3 once per start, on the leader; a pass with a review it could not record tries again.
@Injectable()
export class RecordMissedReviewsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;
  #done = false;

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

    this.#ticking = BackgroundWork.run(() => this.recording.recordMissed())
      .then(({ failed }) => {
        this.#done = failed === 0;
      })
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Recording reviews missed before R11-P3-3',
        );
      });
    await this.#ticking;
    this.#ticking = null;
  }
}
