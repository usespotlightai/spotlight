import type { ConfigurationAuditPort } from '@identity/application/ports/configuration-audit.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { ConnectionOfferDto } from '@integrations/application/dto/connection-offer.dto';
import { OAuth2ServerUnavailableError } from '@integrations/application/errors/oauth2-server-unavailable.error';
import type { OAuth2LinkingPort } from '@integrations/application/ports/oauth2-linking.port';
import type { ReadConnectionOfferQuery } from '@integrations/application/queries/read-connection-offer.query';
import type { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import type { Connecting } from '@integrations/application/services/connecting.service';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type ChangedBy = NonNullable<
  Awaited<ReturnType<ConfigurationAuditPort['lastChangeBySomebody']>>
>['by'];

export class ReadConnectionOfferHandler implements QueryHandlerPort<
  ReadConnectionOfferQuery,
  ConnectionOfferDto
> {
  constructor(
    private readonly connecting: Connecting,
    private readonly linking: OAuth2LinkingPort,
    private readonly connections: IntegrationConnectionRepository,
    private readonly destinations: AgreedDestinations,
    private readonly audit: ConfigurationAuditPort,
    private readonly people: PersonReaderPort,
  ) {}

  async execute(query: ReadConnectionOfferQuery): Promise<ConnectionOfferDto> {
    try {
      const { teamId, workspaceId, owner, integration, definitionId } =
        await this.connecting.to(query);
      const offer = await this.linking.offerOf(teamId, integration.key);

      if (!offer) {
        throw new OAuth2ServerUnavailableError(
          integration.key.value,
          'no-endpoints',
        );
      }

      const existing = await this.connections.of(
        teamId,
        integration.key,
        owner,
      );
      const agreed = existing ? await this.destinations.of(existing) : null;
      const changed = await this.audit.lastChangeBySomebody(
        workspaceId,
        'integration',
        definitionId,
      );

      return {
        integration: integration.key.value,
        name: integration.name,
        owner: owner.kind,
        changedBy: changed ? await this.nameOf(changed.by) : null,
        changedAt: changed?.at ?? null,
        servers: offer.goesTo.origins.map((origin) => ({
          origin,
          added: agreed !== null && !agreed.allow(origin),
        })),
        authorizeUrl: offer.authorize,
        tokenUrl: offer.tokenUrl,
        tokenUrlAdded:
          agreed !== null &&
          !agreed.allowRefreshAt(offer.tokenUrl, offer.discoveredAt),
        scopes: offer.scopes,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async nameOf(by: ChangedBy): Promise<string | null> {
    if (by.kind === 'spotlight') {
      return null;
    }

    const named = await this.people.findMany([UserId.of(by.userId)]);

    return named.get(by.userId)?.name ?? null;
  }
}
