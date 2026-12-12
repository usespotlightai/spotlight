import {
  type PullRequestMergeability,
  READ_MERGEABILITY_EVERY_MS,
} from '@github/application/services/pull-request-mergeability.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import { BackgroundWork } from '@platform/workers/background-work';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

@Injectable()
export class PullRequestMergeabilityWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly mergeability: PullRequestMergeability,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(READ_MERGEABILITY_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = BackgroundWork.run(() => this.mergeability.readDue())
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Reading whether open pull requests merge into their base',
        );
      });
    await this.#ticking;
    this.#ticking = null;
  }
}
