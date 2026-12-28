import type {
  ConfiguredOAuth2Client,
  ConfiguredOAuth2ClientsPort,
} from '@integrations/application/ports/configured-oauth2-clients.port';
import { OAuth2ClientBinding } from '@integrations/domain/value-objects/oauth2-client-binding.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { z } from 'zod';

const webAddress = z.url({ protocol: /^https?$/ });

const clientsSchema = z.record(
  z.string(),
  z.object({
    id: z.string().min(1),
    secret: z.string().min(1),
    authorize: webAddress.optional(),
    token: webAddress.optional(),
    issuer: webAddress.optional(),
  }),
);

const bindingOf = ({
  authorize,
  token,
  issuer,
}: z.infer<typeof clientsSchema>[string]): OAuth2ClientBinding | null =>
  nonEmpty(authorize) && nonEmpty(token)
    ? OAuth2ClientBinding.of({ issuer: issuer ?? null, authorize, token })
    : null;

export class OAuth2Clients implements ConfiguredOAuth2ClientsPort {
  private constructor(
    private readonly byIntegration: ReadonlyMap<string, ConfiguredOAuth2Client>,
  ) {}

  static from(json: string): OAuth2Clients {
    let parsed: unknown;

    try {
      parsed = JSON.parse(json || '{}');
    } catch {
      // The parser's own message quotes the value, and so a secret.
      throw new Error('OAUTH_CLIENTS is not JSON');
    }

    const read = clientsSchema.safeParse(parsed);

    if (!read.success) {
      const wrong = read.error.issues.map(({ path }) =>
        path.length === 0 ? 'its top level' : path.join('.'),
      );

      throw new Error(
        `OAUTH_CLIENTS is wrong at ${wrong.join(', ')}. It must map an integration name to { id, secret, authorize, token }, with the issuer of its authorization server for an MCP server it discovers, as in {"slack":{"id":"...","secret":"...","authorize":"https://slack.com/oauth/v2/authorize","token":"https://slack.com/api/oauth.v2.access"}}`,
      );
    }

    return new OAuth2Clients(
      new Map(
        Object.entries(read.data).map(([integration, client]) => [
          integration,
          { id: client.id, secret: client.secret, binding: bindingOf(client) },
        ]),
      ),
    );
  }

  get unboundIntegrations(): readonly string[] {
    return [...this.byIntegration]
      .filter(([, client]) => client.binding === null)
      .map(([integration]) => integration);
  }

  of(integration: string): ConfiguredOAuth2Client | null {
    return this.byIntegration.get(integration) ?? null;
  }
}
