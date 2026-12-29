import type { ReadDeliveryCommand } from '@integrations/application/commands/read-delivery.command';
import type { CausationPort } from '@integrations/application/ports/causation.port';
import type { DeliveryReactionsPort } from '@integrations/application/ports/delivery-reactions.port';
import type { DeliveryReaderPort } from '@integrations/application/ports/delivery-reader.port';
import type { HookFiringHistoryPort } from '@integrations/application/ports/hook-firing-history.port';
import type { WebhookReading } from '@integrations/application/ports/webhook-provider.port';
import { LOOKUP_CALLS_PER_READ } from '@integrations/application/services/lookup-calls.service';
import type { ProviderForDelivery } from '@integrations/application/services/provider-for-delivery.service';
import { CauseLinks } from '@integrations/domain/services/cause-links';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

const unreadFailureOf = ({
  unread,
  unanswered,
}: Pick<WebhookReading, 'unread' | 'unanswered'>): DeliveryFailure | null => {
  const reasons = [
    ...(unread > 0
      ? [
          `The delivery reached the limit of ${LOOKUP_CALLS_PER_READ} lookup calls in one read, so it did not read ${unread} of its events`,
        ]
      : []),
    ...(unanswered.length > 0
      ? [
          `These expressions had no answer, so what they read is missing: ${unanswered.map((each) => `${each.location} ${each.reason}`).join(', ')}`,
        ]
      : []),
  ];

  return reasons.length > 0
    ? DeliveryFailure.permanent(reasons.join('. '))
    : null;
};

export class ReadDeliveryHandler implements CommandHandlerPort<
  ReadDeliveryCommand,
  DeliveryFailure | null
> {
  constructor(
    private readonly providers: ProviderForDelivery,
    private readonly reader: DeliveryReaderPort,
    private readonly reactions: DeliveryReactionsPort,
    private readonly history: HookFiringHistoryPort,
    private readonly causation: CausationPort,
    private readonly logger: LoggerPort,
  ) {}

  async execute(command: ReadDeliveryCommand): Promise<DeliveryFailure | null> {
    try {
      return await this.read(command);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async read(
    command: ReadDeliveryCommand,
  ): Promise<DeliveryFailure | null> {
    {
      const stored = command.delivered;
      const provider = await this.providers.find({
        integration: stored.integration,
        to: stored.to,
      });

      if (!provider) {
        this.ignored(stored, 'no-provider');
        return null;
      }

      const delivered = {
        headers: stored.headers,
        body: stored.body,
        raw: null,
      };

      const unreceived = await this.reader.receive(provider, delivered);

      if (unreceived) {
        return unreceived;
      }

      const reading = await this.reader.read(provider, delivered);

      if (reading.kind === 'failed') {
        return reading.failure;
      }

      const news = reading.happenings.filter((each) => !each.ourOwn);
      const unread = unreadFailureOf(reading);

      if (news.length === 0) {
        if (!unread) {
          this.ignored(stored, 'nothing-new');
        }

        return unread;
      }

      const workspaceId = await provider.routes(delivered);

      if (!workspaceId) {
        this.ignored(stored, 'no-workspace');
        return null;
      }

      const cause = stored.causeFiringId;
      const fired = cause
        ? await this.history.chainOf(workspaceId, cause)
        : null;

      const failure = await this.causation.runWith(
        this.deliveryChain(fired, stored.integration),
        () =>
          this.reactions.react(
            workspaceId,
            stored.to?.teamId ?? null,
            news,
            stored.receivedAs,
          ),
      );

      return failure ?? unread;
    }
  }

  private ignored(
    stored: ReadDeliveryCommand['delivered'],
    reason: 'no-provider' | 'nothing-new' | 'no-workspace',
  ): void {
    this.logger.info(
      {
        deliveryId: stored.id.value,
        integration: stored.integration.value,
        workspaceId: stored.to?.workspaceId.value,
        teamId: stored.to?.teamId.value,
        reason,
      },
      'Ignored a delivery',
    );
  }

  private deliveryChain(
    fired: CausalChain | null,
    integration: IntegrationKey,
  ): CausalChain {
    return fired
      ? fired.append(CauseLinks.delivery(integration))
      : CausalChain.none();
  }
}
