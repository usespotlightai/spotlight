import {
  CHECK_EVERY_MS,
  type CheckMemoryPullRequests,
} from '@memory/application/services/check-memory-pull-requests.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

@Injectable()
export class CheckMemoryPullRequestsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly checking: CheckMemoryPullRequests,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(CHECK_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.checking.check().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Checking memory pull requests');
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
