import type { ConfiguredOAuth2ClientsPort } from '@integrations/application/ports/configured-oauth2-clients.port';
import {
  BUILT_IN_INTEGRATIONS,
  type BuiltInIntegration,
} from '@integrations/domain/services/built-in-integrations';

/** The built-in integrations that a team can connect on this deployment. */
export class OfferedIntegrations {
  constructor(private readonly clients: ConfiguredOAuth2ClientsPort) {}

  get all(): readonly BuiltInIntegration[] {
    return BUILT_IN_INTEGRATIONS.filter(
      (each) =>
        !each.requiresClient || this.clients.of(each.key.value) !== null,
    );
  }

  find(key: string): BuiltInIntegration | null {
    return this.all.find((each) => each.key.value === key) ?? null;
  }
}
