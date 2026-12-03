import {
  RECOVER_EVERY_MS,
  type RecoverMissedDeliveries,
} from '@integrations/application/services/recover-missed-deliveries.service';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

@Injectable()
export class RecoverMissedDeliveriesWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly recovering: RecoverMissedDeliveries,
    private readonly receivesWebhooks: boolean,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(RECOVER_EVERY_MS)
  async tick(): Promise<void> {
    if (
      this.#ticking ||
      this.#stopped ||
      !this.receivesWebhooks ||
      !this.leadership.held()
    ) {
      return;
    }

    this.#ticking = this.recovering.recover().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Recovering missed deliveries');
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
