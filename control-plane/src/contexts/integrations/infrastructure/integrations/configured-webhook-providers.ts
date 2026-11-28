import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type {
  ConfiguredWebhookProvidersPort,
  OfTeam,
} from '@integrations/application/ports/configured-webhook-providers.port';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { LookupCallsPort } from '@integrations/application/ports/lookup-calls.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import type { TeamConnectionsPort } from '@integrations/application/ports/team-connections.port';
import type { WebhookProviderPort } from '@integrations/application/ports/webhook-provider.port';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import {
  SpotlightCredentials,
  SpotlightSigningSecrets,
} from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import type { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { JwksResolver } from '@integrations/infrastructure/integrations/jwks';
import { WebhookRuntime } from '@integrations/infrastructure/integrations/webhook.runtime';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import type { SecretInjectionPort } from '@secrets/application/ports/secret-injection.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

export class ConfiguredWebhookProviders implements ConfiguredWebhookProvidersPort {
  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly reader: IntegrationReader,
    private readonly jwks: JwksResolver,
    private readonly outbound: HttpOutbound,
    private readonly injection: SecretInjectionPort,
    private readonly limits: OutboundLimitsPort,
    private readonly scope: WorkspaceOutboundScopePort,
    private readonly clock: ClockPort,
    private readonly connections: TeamConnectionsPort,
    private readonly lookups: LookupCallsPort,
  ) {}

  async find(
    team: OfTeam,
    key: IntegrationKey,
  ): Promise<WebhookProviderPort | null> {
    const declared = await this.all(team);

    return declared.find((each) => each.key === key.value) ?? null;
  }

  async all(team: OfTeam): Promise<readonly WebhookProviderPort[]> {
    const definitions = await this.defined.ofTeam(team.teamId);
    const built: WebhookProviderPort[] = [];
    const credentials = new SpotlightCredentials(
      this.injection,
      async () => team.workspaceId,
    );
    const signing = new SpotlightSigningSecrets(
      this.injection,
      team.workspaceId,
    );

    for (const readable of this.reader.readable(definitions).integrations) {
      built.push(
        new WebhookRuntime(
          readable,
          team.workspaceId,
          signing,
          this.clock,
          this.jwks,
          this.outbound,
          credentials,
          this.limits,
          this.scope,
          () => this.connections.activeOf(team.teamId, readable.integration),
          () => this.lookups.forRead(team.teamId),
        ),
      );
    }

    return built;
  }
}
