import {
  scopedTo,
  unscoped,
} from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import { noFiles } from '@integrations/application/ports/notice-file-reader.fake-spec';
import type { OAuth2ClientsPort } from '@integrations/application/ports/oauth2-clients.port';
import type { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import { ConnectionRefresh } from '@integrations/application/services/connection-refresh.service';
import { RefreshConnections } from '@integrations/application/services/refresh-connections.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import { CompiledIntegrationRuntime } from '@integrations/infrastructure/integrations/compiled-integration.runtime';
import { IntegrationReader } from '@integrations/infrastructure/integrations/integration.reader';
import type { OAuth2Discovery } from '@integrations/infrastructure/integrations/oauth2-discovery';
import type { OAuth2Exchange } from '@integrations/infrastructure/integrations/oauth2-exchange';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { noNetwork } from '@integrations/infrastructure/outbound/network-outbound.fake-spec';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { clientsFrom } from '@integrations/integrations.clients.fake-spec';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import { defined } from '@integrations/integrations.definitions.fake-spec';
import { operationsContaining } from '@integrations/integrations.documents.fake-spec';
import {
  callingNoServer,
  discoveringNothing,
} from '@integrations/integrations.mcp.fake-spec';
import {
  goingTo,
  agreedAsStored,
} from '@integrations/integrations.tokens.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { OutboundScope } from '@platform/outbound/outbound-scope';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const expressions = new CelExpressionEngine();

const runtimeWith = (
  outbound: Partial<HttpOutbound>,
  exchange: Partial<OAuth2Exchange> = {},
  clients: OAuth2ClientsPort = clientsFrom(),
  hosts: WorkspaceOutboundScopePort = unscoped,
) =>
  new CompiledIntegrationRuntime(
    new IntegrationReader(expressions, operationsContaining()),
    partial<HttpOutbound>(outbound),
    clients,
    partial<OAuth2Exchange>(exchange),
    discoveringNothing(),
    callingNoServer(),
    unlimited,
    hosts,
    noNetwork,
    noFiles,
  );

const NOW = new Date('2026-09-07T10:00:00.000Z');
const TEAM = TeamId.of('team_1');
const SLACK = IntegrationKey.of('slack');

const CONFIG = `
integration: slack
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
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

const config = () => [defined(CONFIG)];

const nearing = (
  over: { refreshToken?: string | null; client?: string } = {},
) =>
  IntegrationConnection.rehydrate({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TEAM,
    integration: SLACK,
    owner: ConnectionOwner.team(),
    client: OAuth2ClientId.of(over.client ?? 'c-1'),
    accessToken: AccessToken.of('xoxb-old'),
    refreshToken: RefreshToken.maybe(
      'refreshToken' in over ? over.refreshToken : 'xoxe-old',
    ),
    expiresAt: new Date('2026-09-07T10:02:00.000Z'),
    scopes: [OAuthScope.of('chat:write')],
    linkedAccount: 'Acme',
    refreshFailedAt: null,
    refreshClaim: null,
    agreed: goingTo('https://slack.com').refreshingAt(
      'https://slack.com/api/oauth.v2.access',
    ),
    version: 1,
    connectedAt: new Date('2026-09-01T00:00:00.000Z'),
  });

const refreshing = (
  due: readonly IntegrationConnection[],
  tokens: OAuthTokens | null = OAuthTokens.of({
    accessToken: 'xoxb-new',
    refreshToken: 'xoxe-new',
    expiresAt: new Date('2026-09-07T11:00:00.000Z'),
    scopes: ['chat:write'],
    linkedAccount: 'Acme',
  }),
  hosts: WorkspaceOutboundScopePort = unscoped,
) => {
  const connections = new InMemoryIntegrationConnections();
  for (const each of due) {
    connections.add(each);
  }
  const allowedWhileRefreshing: boolean[] = [];
  const refresh = vi.fn(async () => {
    allowedWhileRefreshing.push(
      OutboundScope.allows('slack.com'),
      OutboundScope.allows('elsewhere.example'),
    );
    return tokens;
  });
  const clock = partial<ClockPort>({ now: () => NOW });
  const warn = vi.fn();
  const info = vi.fn();

  const it = new RefreshConnections(
    connections,
    new ConnectionRefresh(
      connections,
      partial<DefinedIntegrationsPort>({
        ofTeam: async () => config(),
      }),
      runtimeWith(
        {},
        { refresh },
        clientsFrom('{"slack":{"id":"c-1","secret":"s-1"}}'),
        hosts,
      ),
      clock,
      { for: async () => {} },
      agreedAsStored,
    ),
    clock,
    { warn, info, error: vi.fn(), debug: vi.fn() },
  );

  return { it, connections, refresh, warn, info, allowedWhileRefreshing };
};

const storedNow = (connections: InMemoryIntegrationConnections) =>
  connections.of(TEAM, SLACK, ConnectionOwner.team());

describe('RefreshConnections', () => {
  it('refreshes within the outbound scope of the connection’s workspace', async () => {
    const { it, allowedWhileRefreshing } = refreshing(
      [nearing()],
      undefined,
      scopedTo('slack.com'),
    );

    await it.refresh();

    expect(allowedWhileRefreshing).toEqual([true, false]);
  });

  it('refreshes a connection near expiry and stores the fresh tokens', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);

    await it.refresh();

    const stored = await storedNow(connections);
    expect(refresh).toHaveBeenCalledOnce();
    expect(stored?.accessToken.value).toBe('xoxb-new');
    expect(stored?.refreshToken?.value).toBe('xoxe-new');
    expect(stored?.refreshClaim).toBeNull();
  });

  it('leaves one with no refresh token alone', async () => {
    const { it, connections, refresh } = refreshing([
      nearing({ refreshToken: null }),
    ]);

    await it.refresh();

    expect(refresh).not.toHaveBeenCalled();
    expect(connections.saved).toEqual([]);
  });

  it('keeps the old token, and remembers the failure, when the token refresh fails', async () => {
    const { it, connections, warn } = refreshing([nearing()], null);

    await it.refresh();

    const stored = await storedNow(connections);
    expect(stored?.accessToken.value).toBe('xoxb-old');
    expect(stored?.refreshFailedAt).toEqual(NOW);
    expect(stored?.refreshClaim).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      { team: 'team_1', integration: 'slack', owner: 'team' },
      'The integration did not refresh a connection',
    );
  });

  it('keeps a connection whose service is down, and refreshes it in a later pass', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);
    refresh.mockRejectedValueOnce(
      new UpstreamError('refreshing a token', 'answered 503', 503),
    );

    await it.refresh();

    expect(await storedNow(connections)).toMatchObject({
      refreshFailedAt: null,
      refreshClaim: null,
    });

    await it.refresh();

    expect((await storedNow(connections))?.accessToken.value).toBe('xoxb-new');
  });

  it('does not refresh a connection made through another OAuth client, and asks to connect again', async () => {
    const { it, connections, refresh, info } = refreshing([
      nearing({ client: 'c-old' }),
    ]);

    await it.refresh();

    const stored = await storedNow(connections);
    expect(refresh).not.toHaveBeenCalled();
    expect(stored?.accessToken.value).toBe('xoxb-old');
    expect(stored?.refreshFailedAt).toEqual(NOW);
    expect(stored?.usable).toBe(false);
    expect(info).toHaveBeenCalledWith(
      { team: 'team_1', integration: 'slack', owner: 'team' },
      'Did not refresh a connection made through another OAuth client',
    );
  });

  it('leaves a connection that someone else refreshes to them', async () => {
    const claimed = nearing().claimRefresh(NOW);
    const { it, refresh } = refreshing([claimed]);

    await it.refresh();

    expect(refresh).not.toHaveBeenCalled();
  });

  it('does nothing when nothing is near expiry', async () => {
    const { it, refresh } = refreshing([]);

    await it.refresh();

    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('a connection that is settled just before its refresh', () => {
  const settledAs = async (
    other: (stored: IntegrationConnection) => IntegrationConnection,
  ) => {
    const connections = new InMemoryIntegrationConnections();
    connections.add(nearing());
    const read = present(await storedNow(connections));
    const refresh = vi.fn<IntegrationRuntimePort['refresh']>();
    const refreshing = new ConnectionRefresh(
      connections,
      partial<DefinedIntegrationsPort>({ ofTeam: async () => config() }),
      partial<IntegrationRuntimePort>({ refresh }),
      partial<ClockPort>({ now: () => NOW }),
      { for: async () => {} },
      partial<AgreedDestinations>({
        settled: async () => {
          await connections.save(other(read));

          return present(await storedNow(connections));
        },
      }),
    );

    return { result: await refreshing.ahead(read), refresh };
  };

  it.each([
    ['claims it', (stored: IntegrationConnection) => stored.claimRefresh(NOW)],
    [
      'refreshes it',
      (stored: IntegrationConnection) =>
        stored.refreshedWith(
          OAuthTokens.of({ accessToken: 'xoxb-2', refreshToken: 'xoxe-2' }),
          'https://slack.com/api/oauth.v2.access',
        ),
    ],
    [
      'finds that it cannot be refreshed',
      (stored: IntegrationConnection) => stored.refreshFailed(NOW),
    ],
  ])('is left to the other server that %s first', async (_what, other) => {
    const { result, refresh } = await settledAs(other);

    expect(result).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
});

// A server that is discovered, which names its own token address. The answer can be wrong once, as while a part of it is down.
describe('a server that names another token address', () => {
  const AGREED_TO = 'https://login.example/token';
  const ODD = 'https://odd.example/token';
  const OVER_AT = new Date('2026-09-07T10:02:00.000Z');

  const discovering = (
    configured = '{"slack":{"id":"c-1","secret":"s-1"}}',
  ) => {
    let now = NOW;
    let token = ODD;
    const connections = new InMemoryIntegrationConnections();
    connections.add(
      IntegrationConnection.rehydrate({
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TEAM,
        integration: SLACK,
        owner: ConnectionOwner.team(),
        client: OAuth2ClientId.of('c-1'),
        accessToken: AccessToken.of('at-old'),
        refreshToken: RefreshToken.of('rt-old'),
        expiresAt: OVER_AT,
        scopes: [],
        linkedAccount: null,
        refreshFailedAt: null,
        refreshClaim: null,
        agreed: goingTo('https://mcp.example').refreshingAt(AGREED_TO),
        version: 1,
        connectedAt: NOW,
      }),
    );
    const sentTo: string[] = [];
    let accepts = true;
    const clock = partial<ClockPort>({ now: () => now });
    const refresh = new ConnectionRefresh(
      connections,
      partial<DefinedIntegrationsPort>({
        ofTeam: async () => [
          defined(`integration: slack
connection:
  oauth2:
    discover: true
mcp:
  url: https://mcp.example/mcp
  auth:
    oauth2:
      connection: true
`),
        ],
      }),
      new CompiledIntegrationRuntime(
        new IntegrationReader(expressions, operationsContaining()),
        partial<HttpOutbound>({}),
        clientsFrom(configured),
        partial<OAuth2Exchange>({
          refresh: async (oauth2) => {
            sentTo.push(oauth2.token);
            return accepts
              ? OAuthTokens.of({
                  accessToken: 'at-new',
                  refreshToken: 'rt-new',
                })
              : null;
          },
        }),
        partial<OAuth2Discovery>({
          endpoints: async () => ({
            issuer: new URL(token).origin,
            authorize: `${new URL(token).origin}/authorize`,
            token,
            registration: null,
            resource: null,
            scopes: [],
            identity: null,
            client: null,
            scopeSeparator: ' ',
            pkce: true,
          }),
        }),
        callingNoServer(),
        unlimited,
        unscoped,
        noNetwork,
        noFiles,
      ),
      clock,
      { for: async () => {} },
      agreedAsStored,
    );
    const stored = async () => {
      const connection = await storedNow(connections);

      if (!connection) {
        throw new Error('there is no connection');
      }

      return connection;
    };

    return {
      sentTo,
      stored,
      ahead: async () => refresh.ahead(await stored()),
      afterUnauthorized: async () =>
        refresh.afterUnauthorized(
          TEAM,
          SLACK,
          ConnectionOwner.team(),
          (await stored()).accessToken,
        ),
      refuses: () => {
        accepts = false;
      },
      answersRightly: () => {
        token = AGREED_TO;
        accepts = true;
      },
      runOut: () => {
        now = OVER_AT;
      },
    };
  };

  it('is refreshed at the address that was agreed to, and never at the new one', async () => {
    const { ahead, stored, sentTo } = discovering();

    expect(await ahead()).toBe('refreshed');

    const connection = await stored();
    expect(sentTo).toEqual([AGREED_TO]);
    expect(connection.accessToken.value).toBe('at-new');
    expect(connection.agreed?.tokenUrl).toBe(AGREED_TO);
  });

  it('keeps a connection that the agreed address refuses while its token is good, and refreshes it once the server answers as before', async () => {
    const { ahead, stored, sentTo, refuses, answersRightly } = discovering();
    refuses();

    expect(await ahead()).toBe('moved-token-url');
    expect(await stored()).toMatchObject({
      usable: true,
      refreshClaim: null,
    });

    answersRightly();

    expect(await ahead()).toBe('refreshed');
    expect(sentTo).toEqual([AGREED_TO, AGREED_TO]);
  });

  it('asks to connect again once the token is over and the agreed address refuses', async () => {
    const { ahead, stored, refuses, runOut } = discovering();
    refuses();
    runOut();

    expect(await ahead()).toBe('moved-token-url');
    expect((await stored()).usable).toBe(false);
  });

  it('asks to connect again where the service refused the token itself, whatever its time says', async () => {
    const { afterUnauthorized, stored, refuses } = discovering();
    refuses();

    expect(await afterUnauthorized()).toBeNull();
    expect((await stored()).usable).toBe(false);
  });

  it.each([
    ['there is no client for the agreed address', '{}'],
    [
      'the connection was made through another client',
      '{"slack":{"id":"c-2","secret":"s-2"}}',
    ],
  ])(
    'sends nothing where %s, and asks only once the token is over',
    async (_why, configured) => {
      const { ahead, stored, sentTo, runOut } = discovering(configured);

      await ahead();
      expect((await stored()).usable).toBe(true);

      runOut();
      await ahead();

      expect((await stored()).usable).toBe(false);
      expect(sentTo).toEqual([]);
    },
  );
});
