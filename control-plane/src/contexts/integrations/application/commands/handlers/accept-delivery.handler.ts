import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import { DeliveryTokenOutOfTimeError } from '@integrations/application/errors/delivery-token-out-of-time.error';
import { DeliveryTooLargeError } from '@integrations/application/errors/delivery-too-large.error';
import { DeliveryUnreadableError } from '@integrations/application/errors/delivery-unreadable.error';
import type {
  UnverifiedDelivery,
  WebhookProviderPort,
} from '@integrations/application/ports/webhook-provider.port';
import type { ProviderForDelivery } from '@integrations/application/services/provider-for-delivery.service';
import {
  type DeliveryAddressee,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryTooDeepError } from '@integrations/domain/exceptions/inbound-delivery-too-deep.error';
import { InboundDeliveryTooLargeError } from '@integrations/domain/exceptions/inbound-delivery-too-large.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

type Refusal =
  | 'unknown-team'
  | 'unknown-integration'
  | 'bad-signature'
  | DeliveryTokenOutOfTimeError['reason']
  | 'too-large'
  | 'too-large-to-store'
  | 'too-deep-to-store';

const REFUSED: DeliveryReceipt = { kind: 'refused' };

export class AcceptDeliveryHandler implements CommandHandlerPort<
  AcceptDeliveryCommand,
  DeliveryReceipt
> {
  constructor(
    private readonly providers: ProviderForDelivery,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly deliveries: InboundDeliveryRepository,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(command: AcceptDeliveryCommand): Promise<DeliveryReceipt> {
    try {
      const to = await this.addresseeOf(command);

      if (to === undefined) {
        return this.refused(command, null, 'unknown-team');
      }

      const integration = IntegrationKey.maybe(command.integration);
      const provider =
        integration && (await this.providers.find({ integration, to }));

      if (!provider) {
        return this.refused(command, to, 'unknown-integration');
      }

      const refusal = await this.refusalOf(provider, command.delivery);

      if (refusal) {
        return this.refused(command, to, refusal);
      }

      const { headers, raw } = command.delivery;
      const delivered = { headers, raw, body: command.delivery.read() };
      const answer = provider.answer?.(delivered) ?? null;

      if (answer !== null) {
        return { kind: 'answered', body: answer };
      }

      return await this.taken(
        command,
        InboundDelivery.receive(
          {
            integration: IntegrationKey.of(provider.key),
            to,
            id: InboundDeliveryId.of(provider.delivery(delivered)),
            headers,
            body: delivered.body,
            causeFiringId:
              command.causeFiringId !== null &&
              command.causeFiringId.trim() !== ''
                ? HookFiringId.of(command.causeFiringId.trim())
                : null,
          },
          this.clock.now(),
        ),
      );
    } catch (error) {
      if (error instanceof DeliveryUnreadableError) {
        return { kind: 'unreadable', reason: error.message };
      }

      rethrowAsApplicationError(error);
    }
  }

  private async taken(
    command: AcceptDeliveryCommand,
    delivery: InboundDelivery,
  ): Promise<DeliveryReceipt> {
    try {
      await this.deliveries.add(delivery);
    } catch (error) {
      if (error instanceof InboundDeliveryTooLargeError) {
        this.refused(command, delivery.to, 'too-large-to-store');

        return { kind: 'too-large', mostBytes: error.mostBytes };
      }

      if (error instanceof InboundDeliveryTooDeepError) {
        this.refused(command, delivery.to, 'too-deep-to-store');
      }

      throw error;
    }

    return { kind: 'accepted' };
  }

  private async addresseeOf(
    command: AcceptDeliveryCommand,
  ): Promise<DeliveryAddressee | null | undefined> {
    const address = command.addressedTo;

    if (!address) {
      return null;
    }

    const team = await this.workspaces.identifyTeam(
      address.slug,
      address.teamKey,
    );

    return team
      ? {
          workspaceId: team.workspaceId,
          teamId: team.teamId,
          teamKey: address.teamKey,
        }
      : undefined;
  }

  private async refusalOf(
    provider: WebhookProviderPort,
    delivery: UnverifiedDelivery,
  ): Promise<Refusal | null> {
    try {
      return (await provider.verifies(delivery)) ? null : 'bad-signature';
    } catch (error) {
      this.logger.warn(
        {
          integration: provider.key,
          error: error instanceof Error ? error.message : undefined,
        },
        'A webhook delivery could not be verified',
      );

      if (error instanceof DeliveryTokenOutOfTimeError) {
        return error.reason;
      }

      return error instanceof DeliveryTooLargeError
        ? 'too-large'
        : 'bad-signature';
    }
  }

  private refused(
    command: AcceptDeliveryCommand,
    to: DeliveryAddressee | null,
    reason: Refusal,
  ): DeliveryReceipt {
    this.logger.warn(
      {
        workspaceId: to?.workspaceId.value,
        teamId: to?.teamId.value,
        integration: command.integration,
        reason,
      },
      'Refused a webhook delivery',
    );

    return REFUSED;
  }
}
