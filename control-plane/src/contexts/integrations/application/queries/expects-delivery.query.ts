import type { DeliveryAddress } from '@integrations/application/commands/accept-delivery.command';
import type { WebhookHeaders } from '@integrations/application/ports/webhook-provider.port';

/** Whether a delivery with these headers can be one that somebody signed for an integration that is there. */
export class ExpectsDeliveryQuery {
  constructor(
    readonly integration: string,
    readonly addressedTo: DeliveryAddress | null,
    readonly headers: WebhookHeaders,
  ) {}
}
