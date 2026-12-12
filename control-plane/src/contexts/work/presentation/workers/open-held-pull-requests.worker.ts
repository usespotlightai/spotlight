import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  OPEN_HELD_EVERY_MS,
  type OpenHeldPullRequests,
} from '@work/application/services/open-held-pull-requests.service';

// Opening a pull request a run asked for is live work: it is not held back for GitHub's allowance like background reads.
@Injectable()
export class OpenHeldPullRequestsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly opening: OpenHeldPullRequests,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(OPEN_HELD_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.opening.processDue().catch((error: unknown) => {
      this.logger.error(
        { err: error },
        'Opening pull requests GitHub’s API limit held',
      );
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
