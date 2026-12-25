import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { OAuth2Endpoints } from '@integrations/infrastructure/integrations/integration.compile';
import type { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Discovery } from '@integrations/infrastructure/integrations/oauth2-discovery';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface OAuth2Link {
  readonly oauth2: OAuth2Endpoints;
  // The server that named the endpoints, or null where the definition writes them out.
  readonly discoveredAt: string | null;
  readonly tokenGoesTo: TokenDestinations;
}

export async function oauth2LinkOf(
  defined: DefinedIntegrationsPort,
  reader: IntegrationReader,
  discovery: OAuth2Discovery,
  teamId: TeamId,
  integration: string,
): Promise<OAuth2Link | null> {
  const definitions = await defined.ofTeam(teamId);

  for (const readable of reader.readable(definitions).integrations) {
    const written = readable.connection?.oauth2;

    if (readable.integration.key.value === integration && written) {
      const oauth2 = await discovery.endpoints(written);

      return oauth2
        ? {
            oauth2,
            discoveredAt: written.discoverAt,
            tokenGoesTo: readable.integration.tokenGoesTo,
          }
        : null;
    }
  }

  return null;
}
