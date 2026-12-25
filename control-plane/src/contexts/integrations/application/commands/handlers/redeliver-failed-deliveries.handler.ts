import type { RedeliverFailedDeliveriesCommand } from '@integrations/application/commands/redeliver-failed-deliveries.command';
import type { DeliveryRedeliveryDto } from '@integrations/application/dto/delivery-redelivery.dto';
import type { DeliveryKey } from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class RedeliverFailedDeliveriesHandler implements CommandHandlerPort<
  RedeliverFailedDeliveriesCommand,
  DeliveryRedeliveryDto
> {
  constructor(
    private readonly deliveries: InboundDeliveryRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(
    command: RedeliverFailedDeliveriesCommand,
  ): Promise<DeliveryRedeliveryDto> {
    try {
      const failed = await this.deliveries.failedSince(
        command.since,
        command.limit + 1,
      );
      const taken = failed.slice(0, command.limit);
      let queued = 0;

      for (const key of taken) {
        queued += (await this.queued(key)) ? 1 : 0;
      }

      const redelivery = { queued, truncated: failed.length > taken.length };

      this.logger.info(
        { since: command.since.toISOString(), ...redelivery },
        'Queued failed deliveries again',
      );

      return redelivery;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // A delivery that changed since it was read, such as one that retention deleted, is left as it is.
  // Each is loaded in its turn, as a delivery can be large.
  private async queued(key: DeliveryKey): Promise<boolean> {
    const delivery = await this.deliveries.current(key);

    if (!delivery?.gaveUp) {
      return false;
    }

    try {
      await this.deliveries.save(delivery.redelivered(this.clock.now()));

      return true;
    } catch (error) {
      if (error instanceof InboundDeliveryVersionConflictError) {
        return false;
      }

      throw error;
    }
  }
}
