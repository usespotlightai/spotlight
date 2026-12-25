import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { ExpectsDeliveryQuery } from '@integrations/application/queries/expects-delivery.query';
import { addresseeOf } from '@integrations/application/services/delivery-addressee';
import type { ProviderForDelivery } from '@integrations/application/services/provider-for-delivery.service';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ExpectsDeliveryHandler implements QueryHandlerPort<
  ExpectsDeliveryQuery,
  boolean
> {
  constructor(
    private readonly providers: ProviderForDelivery,
    private readonly workspaces: WorkspaceReaderPort,
  ) {}

  async execute(query: ExpectsDeliveryQuery): Promise<boolean> {
    const integration = IntegrationKey.maybe(query.integration);
    const to = await addresseeOf(this.workspaces, query.addressedTo);

    if (!integration || to === undefined) {
      return false;
    }

    const provider = await this.providers.find({ integration, to });

    return provider?.isSigned(query.headers) ?? false;
  }
}
