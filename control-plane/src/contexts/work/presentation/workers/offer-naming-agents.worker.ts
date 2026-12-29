import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { OfferNamingAgents } from '@work/application/services/offer-naming-agents.service';

const EVERY_MS = 60_000;

@Injectable()
export class OfferNamingAgentsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #done = false;

  constructor(
    private readonly offers: OfferNamingAgents,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#done = true;
    await this.#ticking;
  }

  // Once for each start of the leader. A team made later hears it when it is made.
  @Interval(EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#done || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.offers
      .everywhere()
      .then(() => {
        this.#done = true;
      })
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Telling teams that they can name an agent',
        );
      });
    await this.#ticking;
    this.#ticking = null;
  }
}
