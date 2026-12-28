import type {
  OAuth2Client,
  OAuth2ClientSource,
} from '@integrations/application/ports/oauth2-clients.port';
import type { ConnectionOwnerKind } from '@integrations/domain/value-objects/connection-owner.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import type { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const OAUTH2_LINKING = Symbol('OAUTH2_LINKING');

export interface OAuth2Start {
  readonly url: string;
  readonly nonce: string;
  readonly expiresAt: Date;
}

export interface OAuth2Returned {
  readonly state: string;
  readonly code: string;
  readonly nonce: string | null;
  readonly viewerId: UserId | null;
}

export interface OAuth2LinkInput {
  readonly teamId: TeamId;
  readonly integration: IntegrationKey;
  readonly by: UserId;
  readonly owner: ConnectionOwnerKind;
  readonly returnTo: string | null;
  // What the person saw and agreed to before they went to sign in.
  readonly agreed: TokenDestinations;
}

export interface OAuth2Authorized extends OAuth2LinkInput {
  readonly client: OAuth2ClientId;
  readonly tokens: OAuthTokens;
}

export type OAuth2Refusal =
  | 'state-not-accepted'
  | 'nonce-mismatch'
  | 'other-person'
  | 'nonce-spent'
  | 'no-team'
  | 'no-oauth2-endpoints'
  // The integration names other servers now than the person agreed to.
  | 'offer-changed'
  | 'egress-blocked'
  | 'no-client'
  | 'client-secret-refused'
  | 'token-exchange-failed';

export interface OAuth2Refused {
  readonly refused: OAuth2Refusal;
  readonly teamId?: TeamId;
  readonly integration?: IntegrationKey;
}

export interface OAuth2Registration extends OAuth2ClientSource {
  readonly endpoint: string | null;
}

export interface OAuth2Offer {
  readonly goesTo: TokenDestinations;
  readonly tokenUrl: string;
  // The server that names the token address, or null where the integration writes it out.
  readonly discoveredAt: string | null;
  readonly authorize: string;
  readonly scopes: readonly string[];
}

export interface OAuth2LinkingPort {
  // What a person agrees to when they connect now.
  offerOf(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<OAuth2Offer | null>;

  registrationFor(
    teamId: TeamId,
    integration: IntegrationKey,
  ): Promise<OAuth2Registration | null>;

  begin(
    input: OAuth2LinkInput,
    client: OAuth2Client,
    // The address that the client was found for. The offer changed where the integration names another one by now.
    authorize: string,
  ): Promise<OAuth2Start | 'offer-changed' | null>;

  authorized(
    returned: OAuth2Returned,
  ): Promise<OAuth2Authorized | OAuth2Refused>;

  landingFor(
    teamId: TeamId,
    integration: IntegrationKey,
    returnTo: string | null,
  ): Promise<string>;
}
