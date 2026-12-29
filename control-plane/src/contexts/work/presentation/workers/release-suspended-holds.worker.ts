import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  RELEASE_SUSPENDED_HOLDS_EVERY_MS,
  type ReleaseSuspendedHolds,
} from '@work/application/services/release-suspended-holds.service';

@Injectable()
export class ReleaseSuspendedHoldsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly holds: ReleaseSuspendedHolds,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(RELEASE_SUSPENDED_HOLDS_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.holds.everywhere().catch((error: unknown) => {
      this.logger.error(
        { err: error },
        'Releasing tasks that suspended members hold from a chat',
      );
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
