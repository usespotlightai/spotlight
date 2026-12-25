import { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import type { OnApplicationBootstrap, Provider } from '@nestjs/common';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';

export class IntegrationsStartup implements OnApplicationBootstrap {
  constructor(
    private readonly destinations: AgreedDestinations,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // Beside the requests, however many connections there are: one that is needed earlier is decided when it is needed.
  onApplicationBootstrap(): void {
    void this.settled().catch((error: unknown) => {
      this.logger.error(
        { err: error },
        'Deciding where connections may send their tokens',
      );
    });
  }

  private async settled(): Promise<void> {
    const startedAt = this.clock.now();
    const { decided, left } = await this.destinations.settleAll();

    if (decided + left > 0) {
      this.logger.info(
        {
          decided,
          left,
          ms: this.clock.now().getTime() - startedAt.getTime(),
        },
        'Decided where connections from before may send their tokens',
      );
    }
  }
}

export const INTEGRATIONS_STARTUP: Provider = {
  provide: IntegrationsStartup,
  inject: [AgreedDestinations, CLOCK, LOGGER],
  useFactory: (
    destinations: AgreedDestinations,
    clock: ClockPort,
    logger: LoggerPort,
  ) => new IntegrationsStartup(destinations, clock, logger),
};
