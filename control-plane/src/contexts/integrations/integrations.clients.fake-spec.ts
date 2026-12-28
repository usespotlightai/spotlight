import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { OAuth2ClientRegistrarPort } from '@integrations/application/ports/oauth2-client-registrar.port';
import type { OAuth2ClientSecretsPort } from '@integrations/application/ports/oauth2-client-secrets.port';
import { OAuth2ClientResolution } from '@integrations/application/services/oauth2-client-resolution.service';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import { OAuth2Clients } from '@integrations/infrastructure/integrations/oauth2-clients';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';

// The clients of a deployment that nothing registered for, with the rules of the product.
export const clientsFrom = (json = '{}'): OAuth2ClientResolution =>
  new OAuth2ClientResolution(
    OAuth2Clients.from(json),
    partial<OAuth2ClientRegistrationRepository>({ of: async () => null }),
    partial<OAuth2ClientRegistrarPort>({}),
    partial<TeamDirectoryPort>({}),
    partial<ClockPort>({}),
    'https://app.example/api/integrations/oauth/callback',
    partial<LoggerPort>({}),
    partial<OAuth2ClientSecretsPort>({}),
  );

export const SLACK_CLIENT = JSON.stringify({
  slack: {
    id: 'c-1',
    secret: 's-1',
    authorize: 'https://slack.com/oauth/authorize',
    token: 'https://slack.com/api/oauth.v2.access',
  },
});
