import type { OAuth2Client } from '@integrations/application/ports/oauth2-clients.port';
import type { OAuth2ClientBinding } from '@integrations/domain/value-objects/oauth2-client-binding.vo';

export const CONFIGURED_OAUTH2_CLIENTS = Symbol('CONFIGURED_OAUTH2_CLIENTS');

export interface ConfiguredOAuth2Client extends OAuth2Client {
  // Null where the deployment names no addresses. Such a client is never used.
  readonly binding: OAuth2ClientBinding | null;
}

export interface ConfiguredOAuth2ClientsPort {
  of(integration: string): ConfiguredOAuth2Client | null;
}
