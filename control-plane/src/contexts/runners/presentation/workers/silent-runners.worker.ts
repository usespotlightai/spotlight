import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { EndSilentRunners } from '@runners/application/services/end-silent-runners.service';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const EVERY_MS = 10 * 60_000;

@Injectable()
export class SilentRunnersWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly ending: EndSilentRunners,
    private readonly logger: LoggerPort,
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

    this.#ticking = this.end();
    await this.#ticking;
    this.#ticking = null;
  }

  private async end(): Promise<void> {
    try {
      await this.ending.endSilent();
    } catch (error) {
      this.logger.error({ err: error }, 'Ending silent runners');
    }
  }
}
