import type { OAuth2Client } from '@integrations/application/ports/oauth2-clients.port';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import type { OAuth2Endpoints } from '@integrations/infrastructure/integrations/integration.compile';
import type { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import { sanitizedForCel } from '@platform/expressions/cel-variables';
import { value } from '@platform/expressions/readings';
import { fieldOf } from '@platform/json/field-of';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type Fetch = typeof globalThis.fetch;

const ANSWERS_WITHIN_MS = 15_000;

// An answer without the tokens in it, at any depth, so that no expression can show one.
const withoutTokens = (answer: unknown): unknown => {
  if (Array.isArray(answer)) {
    return answer.map(withoutTokens);
  }

  if (typeof answer !== 'object' || answer === null) {
    return answer;
  }

  return Object.fromEntries(
    Object.entries(answer)
      .filter(([name]) => !name.toLowerCase().endsWith('_token'))
      .map(([name, held]) => [name, withoutTokens(held)]),
  );
};

const TOO_MANY = 429;

const SERVER_ERROR = 500;

interface Answer {
  readonly status: number;
  readonly ok: boolean;
  readonly body: unknown;
}

// The service could not answer now, which says nothing of the grant. Some send a refused grant with such a status too.
const isOutage = ({ status, body }: Answer): boolean =>
  (status === TOO_MANY || status >= SERVER_ERROR) &&
  fieldOf(body, 'error') !== 'invalid_grant';

export class OAuth2Exchange {
  constructor(
    private readonly policy: OutboundPolicy,
    private readonly clock: ClockPort,
    private readonly fetch: Fetch = policy.fetch,
  ) {}

  async exchange(
    oauth2: OAuth2Endpoints,
    client: OAuth2Client,
    code: string,
    redirectUri: string,
    verifier: string | null,
  ): Promise<OAuthTokens | null> {
    const answer = await this.post(oauth2, client, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      ...(verifier === null ? {} : { code_verifier: verifier }),
    });

    return this.tokensIn(answer, oauth2);
  }

  /** Gives null when the service refuses the refresh token. An outage of the service is thrown, as the token may still be good. */
  async refresh(
    oauth2: OAuth2Endpoints,
    client: OAuth2Client,
    refreshToken: string,
  ): Promise<OAuthTokens | null> {
    const answer = await this.post(oauth2, client, {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });

    if (isOutage(answer)) {
      throw new UpstreamError(
        `refreshing a token at ${new URL(oauth2.token).host}`,
        `answered ${answer.status}`,
        answer.status,
      );
    }

    return this.tokensIn(answer, oauth2);
  }

  private async post(
    oauth2: OAuth2Endpoints,
    client: OAuth2Client,
    grant: Record<string, string>,
  ): Promise<Answer> {
    this.policy.allow(oauth2.token);

    const form = new URLSearchParams({ ...grant, client_id: client.id });

    if (nonEmpty(client.secret)) {
      form.set('client_secret', client.secret);
    }

    if (nonEmpty(oauth2.resource)) {
      form.set('resource', oauth2.resource);
    }

    const reply = await this.fetch(oauth2.token, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(ANSWERS_WITHIN_MS),
      redirect: 'manual',
    });

    return {
      status: reply.status,
      ok: reply.ok,
      body: await reply.json().catch(() => null),
    };
  }

  private tokensIn(
    { ok, body: response }: Answer,
    { identity, scopes: asked }: OAuth2Endpoints,
  ): OAuthTokens | null {
    if (!ok) {
      return null;
    }

    const accessToken = fieldOf(response, 'access_token');

    if (typeof accessToken !== 'string' || accessToken === '') {
      return null;
    }

    const expiresIn = fieldOf(response, 'expires_in');
    const expiresAt =
      typeof expiresIn === 'number'
        ? new Date(this.clock.now().getTime() + expiresIn * 1000)
        : null;

    const scope = fieldOf(response, 'scope');
    const scopes =
      typeof scope === 'string' && scope !== ''
        ? scope.split(/[\s,]+/).filter(Boolean)
        : [...asked];

    const refreshToken = fieldOf(response, 'refresh_token');

    return OAuthTokens.of({
      accessToken,
      refreshToken: typeof refreshToken === 'string' ? refreshToken : null,
      expiresAt,
      scopes,
      linkedAccount: identity
        ? this.named(
            value(identity, {
              response: sanitizedForCel(withoutTokens(response), 'response'),
            }),
          )
        : null,
    });
  }

  private named(read: unknown): string | null {
    return typeof read === 'string' && read !== '' ? read : null;
  }
}
