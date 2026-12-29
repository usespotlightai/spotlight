import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { BackgroundWork } from '@platform/workers/background-work';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { PendingJobsPort } from '@shared-kernel/application/ports/pending-jobs.port';

const EVERY_MS = 2_000;

@Injectable()
export class PendingJobWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  readonly #stopping = new AbortController();

  constructor(
    private readonly jobs: readonly PendingJobsPort[],
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopping.abort();
    await this.#ticking;
    await Promise.all(
      this.jobs.map((source) => source.idle?.() ?? Promise.resolve()),
    );
  }

  @Interval(EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopping.signal.aborted) {
      return;
    }

    this.#ticking = this.processDue();
    await this.#ticking;
    this.#ticking = null;
  }

  private async processDue(): Promise<void> {
    const stopping = this.#stopping.signal;

    for (const source of this.jobs) {
      if (stopping.aborted) {
        return;
      }

      await BackgroundWork.run(() => source.processDue(stopping)).catch(
        (error: unknown) => this.logger.error({ err: error }, source.name),
      );
    }
  }
}
