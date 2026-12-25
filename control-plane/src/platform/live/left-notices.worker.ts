import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { LiveNotices } from '@platform/live/live-notices';
import { Leadership } from '@platform/redis/leadership';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

const EVERY_MS = 5_000;
const LEFT_AFTER_MS = 5_000;
const BATCH = 500;
// Longer than another instance needs to lead after the one that led has died.
const TOLD_AGAIN_MS = 60_000;

// Finishes what a server that died left undone: it numbers and tells the changes that wait, and tells the last numbered ones again.
@Injectable()
export class LeftNoticesWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;
  // Up to when the last changes are told again, by the clock of the log. Null: it did not lead at the last tick.
  #toldAgainUpTo: Date | null = null;

  constructor(
    private readonly live: LiveNotices,
    private readonly leadership: Leadership,
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped) {
      return;
    }

    if (!this.leadership.held()) {
      this.#toldAgainUpTo = null;
      return;
    }

    this.#ticking = this.publishedLeft().then(() => this.toldAgain());
    await this.#ticking;
    this.#ticking = null;
  }

  private publishedLeft(): Promise<void> {
    return this.sweep()
      .then((published) => {
        if (published > 0) {
          this.logger.warn({ published }, 'Published live notices left behind');
        }
      })
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Publishing live notices left behind',
        );
      });
  }

  // The last change of a channel is enough, once nothing followed it for a while: a later one shows a browser what it missed.
  private async toldAgain(): Promise<void> {
    try {
      this.#toldAgainUpTo = await this.live.tellAgain(
        this.#toldAgainUpTo,
        { leastMs: LEFT_AFTER_MS, mostMs: TOLD_AGAIN_MS },
        BATCH,
      );
    } catch (error) {
      this.logger.error({ err: error }, 'Telling the last live changes again');
    }
  }

  sweep(): Promise<number> {
    return this.live.publishLeft(
      new Date(this.clock.now().getTime() - LEFT_AFTER_MS),
      BATCH,
    );
  }
}
