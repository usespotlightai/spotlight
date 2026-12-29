import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { OAuth2ClientSecretRefusedError } from '@integrations/application/errors/oauth2-client-secret-refused.error';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  OAuth2Client,
  OAuth2ClientsPort,
} from '@integrations/application/ports/oauth2-clients.port';
import type {
  OAuth2Authorized,
  OAuth2LinkInput,
  OAuth2LinkingPort,
  OAuth2Offer,
  OAuth2Refusal,
  OAuth2Refused,
  OAuth2Registration,
  OAuth2Returned,
  OAuth2Start,
} from '@integrations/application/ports/oauth2-linking.port';
import type { OAuth2NoncesPort } from '@integrations/application/ports/oauth2-nonces.port';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import {
  oauth2LinkOf,
  type OAuth2Link,
} from '@integrations/infrastructure/integrations/oauth2-config';
import {
  clientSourceOf,
  type OAuth2Discovery,
} from '@integrations/infrastructure/integrations/oauth2-discovery';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import {
  OAuth2State,
  type OpenedOAuth2Intent,
} from '@integrations/infrastructure/integrations/oauth2-state';
import { returnPathOf } from '@integrations/infrastructure/integrations/return-to';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const NONCE_BYTES = 32;

const goesToNow = (link: OAuth2Link): TokenDestinations =>
  link.tokenGoesTo.refreshingAt(link.oauth2.token);

const sameNonce = (one: string, other: string): boolean => {
  const a = Buffer.from(one);
  const b = Buffer.from(other);

  return a.length === b.length && timingSafeEqual(a, b);
};

const refused = (
  reason: OAuth2Refusal,
  intent?: OpenedOAuth2Intent,
): OAuth2Refused => ({
  refused: reason,
  ...(intent && {
    teamId: TeamId.of(intent.teamId),
    integration: IntegrationKey.of(intent.integration),
  }),
});

export class OAuth2Linking implements OAuth2LinkingPort {
  constructor(
    private readonly defined: DefinedIntegrationsPort,
    private readonly reader: IntegrationReader,
    private readonly discovery: OAuth2Discovery,
    private readonly clients: OAuth2ClientsPort,
    private readonly exchange: OAuth2Exchange,
    private readonly teams: TeamDirectoryPort,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly state: OAuth2State,
    private readonly nonces: OAuth2NoncesPort,
    private readonly clock: ClockPort,
    private readonly base: string,
    private readonly callback: string,
    private readonly scope: WorkspaceOutboundScopePort,
  ) {}

  registrationFor(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<OAuth2Registration | null> {
    return this.onBehalfOf(teamId, async () => {
      const oauth2 = (await this.linkOf(teamId, integration.value))?.oauth2;

      return oauth2
        ? {
            endpoint: oauth2.registration,
            ...clientSourceOf(oauth2),
          }
        : null;
    });
  }

  offerOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<OAuth2Offer | null> {
    return this.onBehalfOf(teamId, async () => {
      const link = await this.linkOf(teamId, integration.value);

      return link
        ? {
            goesTo: goesToNow(link),
            tokenUrl: link.oauth2.token,
            discoveredAt: link.discoveredAt,
            authorize: link.oauth2.authorize,
            scopes: link.oauth2.scopes,
          }
        : null;
    });
  }

  begin(
    input: OAuth2LinkInput,
    client: OAuth2Client,
    authorize: string,
  ): Promise<OAuth2Start | 'offer-changed' | null> {
    return this.onBehalfOf(input.teamId, () =>
      this.begun(input.teamId, input, client, authorize),
    );
  }

  private linkOf(
    teamId: TeamId,
    integration: string,
  ): Promise<OAuth2Link | null> {
    return oauth2LinkOf(
      this.defined,
      this.reader,
      this.discovery,
      teamId,
      integration,
    );
  }

  private async begun(
    teamId: TeamId,
    input: OAuth2LinkInput,
    client: OAuth2Client,
    expectedAuthorize: string,
  ): Promise<OAuth2Start | 'offer-changed' | null> {
    const link = await this.linkOf(teamId, input.integration.value);

    if (!link) {
      return null;
    }

    const { oauth2 } = link;

    if (
      oauth2.authorize !== expectedAuthorize ||
      !input.agreed.equals(goesToNow(link))
    ) {
      return 'offer-changed';
    }

    const nonce = randomBytes(NONCE_BYTES).toString('base64url');
    const signed = this.state.sign({
      teamId: input.teamId.value,
      integration: input.integration.value,
      by: input.by.value,
      owner: input.owner,
      returnTo: returnPathOf(input.returnTo),
      agreement: OAuth2State.agreementOf(input.agreed),
      nonce,
    });

    const authorize = new URL(oauth2.authorize);
    authorize.searchParams.set('client_id', client.id);
    authorize.searchParams.set('redirect_uri', this.callback);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set(
      'scope',
      oauth2.scopes.join(oauth2.scopeSeparator),
    );
    authorize.searchParams.set('state', signed.token);
    if (oauth2.pkce) {
      authorize.searchParams.set(
        'code_challenge',
        OAuth2State.challengeOf(this.state.verifierFor(nonce)),
      );
      authorize.searchParams.set('code_challenge_method', 'S256');
    }

    if (nonEmpty(oauth2.resource)) {
      authorize.searchParams.set('resource', oauth2.resource);
    }

    return { url: authorize.toString(), nonce, expiresAt: signed.expiresAt };
  }

  async authorized(
    returned: OAuth2Returned,
  ): Promise<OAuth2Authorized | OAuth2Refused> {
    const intent = this.state.open(returned.state);

    if (!intent) {
      return refused('state-not-accepted');
    }

    if (!nonEmpty(returned.nonce) || !sameNonce(returned.nonce, intent.nonce)) {
      return refused('nonce-mismatch', intent);
    }

    if (returned.viewerId?.value !== intent.by) {
      return refused('other-person', intent);
    }

    if (
      !(await this.nonces.spend(
        intent.nonce,
        intent.expiresAt,
        this.clock.now(),
      ))
    ) {
      return refused('nonce-spent', intent);
    }

    const teamId = TeamId.of(intent.teamId);

    return (
      (await this.onBehalfOf(teamId, () =>
        this.exchanged(teamId, intent, returned),
      )) ?? refused('no-team', intent)
    );
  }

  private async exchanged(
    teamId: TeamId,
    intent: OpenedOAuth2Intent,
    returned: OAuth2Returned,
  ): Promise<OAuth2Authorized | OAuth2Refused> {
    try {
      return await this.exchangedWithinEgress(teamId, intent, returned);
    } catch (error) {
      if (error instanceof EgressBlockedError) {
        return refused('egress-blocked', intent);
      }

      if (error instanceof OAuth2ClientSecretRefusedError) {
        return refused('client-secret-refused', intent);
      }

      throw error;
    }
  }

  private async exchangedWithinEgress(
    teamId: TeamId,
    intent: OpenedOAuth2Intent,
    returned: OAuth2Returned,
  ): Promise<OAuth2Authorized | OAuth2Refused> {
    const link = await this.linkOf(teamId, intent.integration);

    if (!link) {
      return refused('no-oauth2-endpoints', intent);
    }

    const { oauth2 } = link;

    const agreed = goesToNow(link);

    if (OAuth2State.agreementOf(agreed) !== intent.agreement) {
      return refused('offer-changed', intent);
    }

    const client = await this.clients.existingFor(
      teamId,
      IntegrationKey.of(intent.integration),
      clientSourceOf(oauth2),
    );

    if (!client) {
      return refused('no-client', intent);
    }

    const tokens = await this.exchange.exchange(
      oauth2,
      client,
      returned.code,
      this.callback,
      oauth2.pkce ? this.state.verifierFor(intent.nonce) : null,
    );

    if (!tokens) {
      return refused('token-exchange-failed', intent);
    }

    return {
      teamId,
      integration: IntegrationKey.of(intent.integration),
      by: UserId.of(intent.by),
      owner: intent.owner,
      returnTo: intent.returnTo,
      client: OAuth2ClientId.of(client.id),
      tokens,
      agreed,
    };
  }

  private async onBehalfOf<T>(
    teamId: TeamId,
    work: () => Promise<T | null>,
  ): Promise<T | null> {
    const team = await this.teams.find(teamId);

    return team ? this.scope.within(team.workspaceId, work) : null;
  }

  async landingFor(
    teamId: TeamId,
    integration: IntegrationKey,
    returnTo: string | null,
  ): Promise<string> {
    const landing = returnPathOf(returnTo);

    if (nonEmpty(landing)) {
      return `${this.base}${landing}?connected=${encodeURIComponent(integration.value)}`;
    }

    const team = await this.teams.find(teamId);
    const slug = team ? await this.workspaces.slugOf(team.workspaceId) : null;

    const where = nonEmpty(slug)
      ? `${this.base}/w/${slug}/settings/team/${teamId.value}/integrations`
      : this.base;

    return `${where}?connected=${encodeURIComponent(integration.value)}`;
  }
}
