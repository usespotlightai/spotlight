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

@Injectable()
export class LeftNoticesWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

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
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.sweep()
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
    await this.#ticking;
    this.#ticking = null;
  }

  sweep(): Promise<number> {
    return this.live.publishLeft(
      new Date(this.clock.now().getTime() - LEFT_AFTER_MS),
      BATCH,
    );
  }
}
