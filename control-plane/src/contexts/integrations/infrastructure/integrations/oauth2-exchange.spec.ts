import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import {
  compileIntegration,
  type OAuth2Endpoints,
} from '@integrations/infrastructure/integrations/integration.compile';
import { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { bodyOf, callAt } from '@integrations/integrations.requests.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';

const expressions = new CelExpressionEngine();

const NOW = new Date('2026-09-07T10:00:00.000Z');
const CLIENT = { id: 'c-1', secret: 's-1' };

const FIXTURE = `
integration: slack
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
    scopes:
      - chat:write
    identity: '\${{ response.team.name }}'
webhook:
  verify:
    token:
      secret: secret.SLACK_SIGNING_SECRET
  events:
    - when: '\${{ true }}'
      raise:
        happening: slack.app_mention
        marks:
          - kind: slack.thread
            value: '\${{ body.event.ts }}'
`;

const oauth2 = (identity = 'response.team.name'): OAuth2Endpoints => {
  const read = compileIntegration(
    parseYaml(FIXTURE.replace('response.team.name', identity)),
    expressions,
  );
  const written = read.ok ? read.readable.connection?.oauth2 : null;

  if (!written || written.discoverAt !== null) {
    throw new Error('fixture did not compile with oauth2 endpoints');
  }

  return { ...written, issuer: null };
};

const replying = (body: unknown, status = 200) =>
  vi.fn<typeof globalThis.fetch>(
    async () => new Response(JSON.stringify(body), { status }),
  );

const clock = partial<ClockPort>({ now: () => NOW });

describe('OAuth2Exchange', () => {
  it.each([
    'response.access_token',
    'response.refresh_token',
    'response.authed_user.access_token',
    'response.bots[0].bot_token',
    'string(response)',
  ])('shows no token as the identity with %s', async (identity) => {
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      replying({
        access_token: 'xoxb-1',
        refresh_token: 'xoxe-1',
        authed_user: { access_token: 'xoxp-1' },
        bots: [{ bot_token: 'xoxb-2' }],
      }),
    );

    const tokens = await exchange.refresh(oauth2(identity), CLIENT, 'xoxe-0');

    expect(tokens?.accessToken.value).toBe('xoxb-1');
    expect(tokens?.linkedAccount).toBeNull();
  });

  it('turns a code into tokens, an expiry, scopes and an identity', async () => {
    const fetch = replying({
      access_token: 'xoxb-1',
      refresh_token: 'xoxe-1',
      expires_in: 3600,
      scope: 'chat:write channels:read',
      team: { name: 'Acme' },
    });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    const tokens = await exchange.exchange(
      oauth2(),
      CLIENT,
      'the-code',
      'https://app.example/callback',
      'the-verifier',
    );

    expect(tokens?.accessToken.value).toBe('xoxb-1');
    expect(tokens?.refreshToken?.value).toBe('xoxe-1');
    expect(tokens?.expiresAt).toEqual(new Date('2026-09-07T11:00:00.000Z'));
    expect(tokens?.scopes.map((each) => each.value)).toEqual([
      'chat:write',
      'channels:read',
    ]);
    expect(tokens?.linkedAccount).toBe('Acme');
  });

  it('sends the code and the client credentials to the token endpoint', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    await exchange.exchange(
      oauth2(),
      CLIENT,
      'the-code',
      'https://app.example/callback',
      'the-verifier',
    );

    const [url, init] = callAt(fetch);
    expect(url).toBe('https://slack.com/api/oauth.v2.access');
    const form = new URLSearchParams(bodyOf(init));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('the-code');
    expect(form.get('redirect_uri')).toBe('https://app.example/callback');
    expect(form.get('client_id')).toBe('c-1');
    expect(form.get('client_secret')).toBe('s-1');
    expect(form.get('code_verifier')).toBe('the-verifier');
    expect(form.get('resource')).toBeNull();
  });

  it('sends no verifier for a connection without PKCE', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    await exchange.exchange(
      oauth2(),
      CLIENT,
      'code-1',
      'https://app.example/api/integrations/oauth/callback',
      null,
    );

    const [, init] = callAt(fetch);
    expect(new URLSearchParams(bodyOf(init)).has('code_verifier')).toBe(false);
  });

  it('sends only the client id for a client registered without a secret', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    await exchange.refresh(oauth2(), { id: 'public-1', secret: null }, 'r-1');

    const [, init] = callAt(fetch);
    const form = new URLSearchParams(bodyOf(init));
    expect(form.get('client_id')).toBe('public-1');
    expect(form.has('client_secret')).toBe(false);
  });

  it('names the resource it wants a token for, where the file names one', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    await exchange.refresh(
      { ...oauth2(), resource: 'https://mcp.slack.com/' },
      CLIENT,
      'r-1',
    );

    const [, init] = callAt(fetch);
    expect(new URLSearchParams(bodyOf(init)).get('resource')).toBe(
      'https://mcp.slack.com/',
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('falls back to the file’s scopes where the service names none', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    const tokens = await exchange.exchange(
      oauth2(),
      CLIENT,
      'the-code',
      'https://app.example/callback',
      'the-verifier',
    );

    expect(tokens?.scopes.map((each) => each.value)).toEqual(['chat:write']);
  });

  it('refreshes with the refresh token', async () => {
    const fetch = replying({ access_token: 'xoxb-2', refresh_token: 'xoxe-2' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    const tokens = await exchange.refresh(oauth2(), CLIENT, 'xoxe-1');

    const [, init] = callAt(fetch);
    const form = new URLSearchParams(bodyOf(init));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('xoxe-1');
    expect(tokens?.accessToken.value).toBe('xoxb-2');
  });

  it('blocks a token endpoint the deployment did not allow', async () => {
    const fetch = replying({ access_token: 'xoxb-1' });
    const exchange = new OAuth2Exchange(
      allowingOutbound(['example.com']),
      clock,
      fetch,
    );

    await expect(
      exchange.exchange(
        oauth2(),
        CLIENT,
        'c',
        'https://app.example/callback',
        'v',
      ),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores nothing when the service answers with an error', async () => {
    const fetch = replying({ error: 'bad_code' }, 400);
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    expect(
      await exchange.exchange(
        oauth2(),
        CLIENT,
        'c',
        'https://app.example/cb',
        'v',
      ),
    ).toBeNull();
  });

  const refreshingWith = (fetch: typeof globalThis.fetch) =>
    new OAuth2Exchange(allowingOutbound(['slack.com']), clock, fetch).refresh(
      oauth2(),
      CLIENT,
      'r-1',
    );

  it.each([429, 500, 502, 503, 504])(
    'takes a %i to a refresh for an outage, not for a refusal of the token',
    async (status) => {
      await expect(
        refreshingWith(replying({ error: 'try_later' }, status)),
      ).rejects.toMatchObject({
        name: 'UpstreamError',
        status,
        retryable: true,
      });
      await expect(
        refreshingWith(
          async () => new Response('<html>Busy</html>', { status }),
        ),
      ).rejects.toMatchObject({ name: 'UpstreamError', status });
    },
  );

  it.each([
    [400, { error: 'invalid_grant' }],
    [401, { error: 'invalid_client' }],
    [500, { error: 'invalid_grant' }],
    [200, { ok: false, error: 'invalid_refresh_token' }],
  ])('takes a %i with %o for a refusal of the token', async (status, body) => {
    expect(await refreshingWith(replying(body, status))).toBeNull();
  });

  it('connects nothing when the service cannot answer for a code', async () => {
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      replying({}, 503),
    );

    expect(
      await exchange.exchange(
        oauth2(),
        CLIENT,
        'c',
        'https://app.example/cb',
        'v',
      ),
    ).toBeNull();
  });

  it('never follows a redirect from the token endpoint, and stores nothing from it', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(null, {
          status: 307,
          headers: { location: 'https://elsewhere.example/token' },
        }),
    );
    const exchange = new OAuth2Exchange(
      allowingOutbound(['slack.com']),
      clock,
      fetch,
    );

    expect(await exchange.refresh(oauth2(), CLIENT, 'r-1')).toBeNull();
    const [, init] = callAt(fetch);
    expect(init?.redirect).toBe('manual');
    expect(fetch).toHaveBeenCalledOnce();
  });
});
