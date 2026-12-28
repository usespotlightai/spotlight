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
import {
  clientsFrom,
  SLACK_CLIENT,
} from '@integrations/integrations.clients.fake-spec';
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
import {
  entriesApart,
  FakeOutage,
} from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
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
  over: {
    refreshToken?: string | null;
    client?: string;
    team?: TeamId;
    workspace?: string;
    owner?: ConnectionOwner;
    expiresAt?: Date;
  } = {},
) =>
  IntegrationConnection.rehydrate({
    workspaceId: WorkspaceId.of(over.workspace ?? 'ws_1'),
    teamId: over.team ?? TEAM,
    integration: SLACK,
    owner: over.owner ?? ConnectionOwner.team(),
    client: OAuth2ClientId.of(over.client ?? 'c-1'),
    accessToken: AccessToken.of('xoxb-old'),
    refreshToken: RefreshToken.maybe(
      'refreshToken' in over ? over.refreshToken : 'xoxe-old',
    ),
    expiresAt: over.expiresAt ?? new Date('2026-09-07T10:02:00.000Z'),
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
  configured = SLACK_CLIENT,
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
  let now = NOW;
  const clock = partial<ClockPort>({ now: () => now });
  const warn = vi.fn();
  const info = vi.fn();

  const { apart, reported } = entriesApart(() => now);
  const it = new RefreshConnections(
    connections,
    new ConnectionRefresh(
      connections,
      partial<DefinedIntegrationsPort>({
        ofTeam: async () => config(),
      }),
      runtimeWith({}, { refresh }, clientsFrom(configured), hosts),
      clock,
      { for: async () => {} },
      agreedAsStored,
    ),
    clock,
    { warn, info, error: vi.fn(), debug: vi.fn() },
    apart,
  );

  return {
    it,
    connections,
    refresh,
    warn,
    info,
    allowedWhileRefreshing,
    reported,
    apart,
    clock,
    later: (minutes: number) => {
      now = new Date(now.getTime() + minutes * 60_000);
    },
  };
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

  it.each([
    ['is for another token address', 'https://elsewhere.example/token'],
    ['names no addresses', undefined],
  ])(
    'sends nothing where the client %s, says so once an hour, and keeps the connection',
    async (_what, token) => {
      const { it, connections, refresh, warn, later } = refreshing(
        [nearing()],
        undefined,
        undefined,
        JSON.stringify({
          slack: {
            id: 'c-1',
            secret: 's-1',
            ...(token !== undefined && {
              authorize: 'https://slack.com/oauth/authorize',
              token,
            }),
          },
        }),
      );

      await it.refresh();
      later(1);
      await it.refresh();

      expect(refresh).not.toHaveBeenCalled();
      expect(await storedNow(connections)).toMatchObject({
        usable: true,
        refreshFailedAt: null,
        refreshClaim: null,
      });
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        { team: 'team_1', integration: 'slack', owner: 'team' },
        'Did not refresh a connection without a usable OAuth client',
      );

      later(60);
      await it.refresh();

      expect(warn).toHaveBeenCalledTimes(2);
    },
  );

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
    const { it, connections, refresh, later } = refreshing([nearing()]);
    refresh.mockRejectedValueOnce(
      new UpstreamError('refreshing a token', 'answered 503', 503),
    );

    await it.refresh();

    expect(await storedNow(connections)).toMatchObject({
      refreshFailedAt: null,
      refreshClaim: null,
    });

    later(1);
    await it.refresh();

    expect((await storedNow(connections))?.accessToken.value).toBe('xoxb-new');
  });

  it('leaves the renewal to the server that took it over from one that got no answer for longer than its turn', async () => {
    const { it, connections, refresh, later } = refreshing([nearing()]);
    const answers: ((error: Error) => void)[] = [];
    refresh.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          answers.push(reject);
        }),
    );
    const asked = (times: number) =>
      vi.waitFor(() => {
        expect(refresh).toHaveBeenCalledTimes(times);
      });

    const slow = it.refresh();
    await asked(1);
    later(0.5);
    const other = it.refresh();
    await asked(2);
    answers.shift()?.(new Error('no answer'));
    await slow;

    expect((await storedNow(connections))?.refreshClaim).not.toBeNull();

    answers.shift()?.(new Error('no answer'));
    await other;
    expect((await storedNow(connections))?.refreshClaim).toBeNull();
  });

  it('keeps the tokens of a connection that was removed and made again while the old one was refreshed', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);
    refresh.mockImplementation(async () => {
      const old = present(await storedNow(connections));
      const tokens = (number: number) =>
        OAuthTokens.of({
          accessToken: `xoxb-again-${number}`,
          refreshToken: `xoxe-again-${number}`,
        });
      const again = {
        client: old.client,
        agreed: goingTo('https://slack.com'),
      };

      await connections.remove(old);
      await connections.save(
        IntegrationConnection.connectFrom({
          workspaceId: old.workspaceId,
          teamId: old.teamId,
          integration: old.integration,
          owner: old.owner,
          tokens: tokens(1),
          at: NOW,
          ...again,
        }),
      );
      // As many writes as the old one had, so both have the same version.
      await connections.save(
        present(await storedNow(connections)).reconnectedWith(
          tokens(2),
          again.client,
          again.agreed,
          NOW,
        ),
      );
      expect((await storedNow(connections))?.version).toBe(old.version);

      return OAuthTokens.of({ accessToken: 'xoxb-new' });
    });

    await it.refresh();

    expect((await storedNow(connections))?.accessToken.value).toBe(
      'xoxb-again-2',
    );
  });

  it('claims nothing of a connection that was removed and made again since it was read', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);
    const save = connections.save.bind(connections);
    vi.spyOn(connections, 'save').mockImplementationOnce(async (claimed) => {
      await connections.remove(present(await storedNow(connections)));
      await save(
        IntegrationConnection.connectFrom({
          workspaceId: claimed.workspaceId,
          teamId: claimed.teamId,
          integration: claimed.integration,
          owner: claimed.owner,
          client: claimed.client,
          tokens: OAuthTokens.of({ accessToken: 'xoxb-again' }),
          agreed: goingTo('https://slack.com'),
          at: NOW,
        }),
      );
      expect((await storedNow(connections))?.version).toBe(claimed.version);
      await save(claimed);
    });

    await it.refresh();

    expect(refresh).not.toHaveBeenCalled();
    expect((await storedNow(connections))?.accessToken.value).toBe(
      'xoxb-again',
    );
  });

  it('keeps a connection that another server renewed, when the service refuses the first one late', async () => {
    const { it, connections, refresh, later } = refreshing([nearing()]);
    const answers: ((tokens: OAuthTokens | null) => void)[] = [];
    refresh.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    const asked = (times: number) =>
      vi.waitFor(() => {
        expect(refresh).toHaveBeenCalledTimes(times);
      });

    const slow = it.refresh();
    await asked(1);
    later(0.5);
    const other = it.refresh();
    await asked(2);
    // The service gives no new refresh token, so the first one stays.
    answers.pop()?.(
      OAuthTokens.of({
        accessToken: 'xoxb-new',
        expiresAt: new Date('2026-09-07T11:00:00.000Z'),
      }),
    );
    await other;
    connections.saved.length = 0;
    answers.pop()?.(null);
    await slow;

    const stored = await storedNow(connections);
    expect(stored?.accessToken.value).toBe('xoxb-new');
    expect(stored?.usable).toBe(true);
    expect(connections.saved).toEqual([]);
  });

  it('leaves the tokens alone of a connection that was made again just after it was claimed', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);
    const save = connections.save.bind(connections);
    vi.spyOn(connections, 'save').mockImplementationOnce(async (claimed) => {
      await save(claimed);
      await save(
        present(await storedNow(connections)).reconnectedWith(
          OAuthTokens.of({
            accessToken: 'xoxb-again',
            refreshToken: 'xoxe-again',
          }),
          claimed.client,
          goingTo('https://slack.com').refreshingAt(
            'https://slack.com/api/oauth.v2.access',
          ),
          NOW,
        ),
      );
    });

    await it.refresh();

    expect(refresh).not.toHaveBeenCalled();
    expect((await storedNow(connections))?.accessToken.value).toBe(
      'xoxb-again',
    );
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

  it('leaves a connection that another server claims first to that server, reports nothing, and lets it not rest', async () => {
    const { it, connections, refresh, warn, reported } = refreshing([
      nearing(),
    ]);
    connections.conflictOnNext();

    await it.refresh();
    expect(refresh).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
    expect(warn).not.toHaveBeenCalled();

    await it.refresh();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('refreshes the connections behind one that cannot be read, reports that one once, and tries it again a minute later', async () => {
    const other = TeamId.of('team_2');
    const { it, connections, refresh, reported, later } = refreshing([
      nearing(),
      nearing({ team: other }),
    ]);
    const of = connections.of.bind(connections);
    const reading = vi
      .spyOn(connections, 'of')
      .mockImplementation(async (team, integration, owner) => {
        if (team.equals(TEAM)) {
          throw new Error('does not decrypt');
        }
        return of(team, integration, owner);
      });

    await it.refresh();
    await it.refresh();

    expect(refresh).toHaveBeenCalledOnce();
    expect(reported).toMatchObject([
      { about: { source: 'Refreshing connections', teamId: 'team_1' } },
    ]);

    reading.mockRestore();
    later(1);
    await it.refresh();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('lets a provider that does not answer rest for longer each time, but asks it once more before the token expires', async () => {
    const { it, refresh, reported, later } = refreshing([
      nearing({ expiresAt: new Date('2026-09-07T10:04:50.000Z') }),
    ]);
    refresh.mockRejectedValue(new Error('busy'));
    const asked: number[] = [];

    for (let minute = 0; minute <= 70; minute += 0.5) {
      const before = refresh.mock.calls.length;

      await it.refresh();
      if (refresh.mock.calls.length > before) {
        asked.push(minute);
      }
      later(0.5);
    }

    // Two minutes before it expires at 4:50, and then every five minutes.
    expect(asked.slice(0, 6)).toEqual([0, 1, 3, 8, 13, 18]);
    expect(reported).toEqual([]);
  });

  it('ends the pass when a connection cannot be read for an outage, and lets none rest', async () => {
    const { it, connections, refresh } = refreshing([nearing()]);
    const reading = vi
      .spyOn(connections, 'of')
      .mockRejectedValueOnce(new FakeOutage());

    await expect(it.refresh()).rejects.toBeInstanceOf(FakeOutage);
    reading.mockRestore();
    await it.refresh();

    expect(refresh).toHaveBeenCalledOnce();
  });

  it('refreshes other teams while the provider of one does not answer, and a team no longer than half a minute', async () => {
    const slow = Array.from({ length: 6 }, (_, at) =>
      nearing({ team: TeamId.of(`slow_${at}`), workspace: 'ws_slow' }),
    );
    const { connections, clock, apart, later } = refreshing([
      ...slow,
      nearing({ team: TeamId.of('good'), workspace: 'ws_good' }),
    ]);
    const answers: (() => void)[] = [];
    const asked: string[] = [];
    const pass = new RefreshConnections(
      connections,
      partial<ConnectionRefresh>({
        ahead: async (each) => {
          asked.push(each.teamId.value);
          if (each.workspaceId.value === 'ws_slow') {
            await new Promise<void>((resolve) => answers.push(resolve));
          }
          return 'refreshed';
        },
      }),
      clock,
      { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
      apart,
    ).refresh();

    await vi.waitFor(() => {
      expect(asked).toHaveLength(4);
    });
    expect(asked).toContain('good');
    later(0.5);
    while (asked.length < 7 || answers.length > 0) {
      answers.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await pass;
    expect(asked).toHaveLength(7);
  });

  it('leaves the rest of a team to the next pass once its first ones took half a minute', async () => {
    const owned = (name: string) =>
      nearing({ owner: ConnectionOwner.person(UserId.of(name)) });
    const { it, refresh, later } = refreshing([
      owned('ann'),
      owned('ben'),
      owned('cat'),
    ]);
    refresh.mockImplementation(async () => {
      later(0.25);
      throw new Error('busy');
    });

    await it.refresh();
    expect(refresh).toHaveBeenCalledTimes(2);
    refresh.mockClear();
    await it.refresh();
    expect(refresh).toHaveBeenCalledOnce();
  });

  // Of one workspace, of which three teams are refreshed at a time.
  const silentTeams = (count: number) =>
    Array.from({ length: count }, (_, at) =>
      nearing({
        team: TeamId.of(`silent_${at}`),
        expiresAt: new Date(NOW.getTime() + 60_000 + at),
      }),
    );

  const passes = (
    due: readonly IntegrationConnection[],
    takes: (team: string) => number,
  ) => {
    const { connections, clock, apart, later } = refreshing(due);
    const asked: string[] = [];
    const refresher = new RefreshConnections(
      connections,
      partial<ConnectionRefresh>({
        ahead: async (each) => {
          asked.push(each.teamId.value);
          later(takes(each.teamId.value));
          return 'refreshed';
        },
      }),
      clock,
      { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
      apart,
    );

    return {
      asked,
      pass: async (stopping?: () => boolean) => {
        asked.length = 0;
        await refresher.refresh(stopping);

        return [...asked];
      },
    };
  };

  it('begins no team once a pass took 45 seconds, and begins the next pass with those left', async () => {
    const last = nearing({
      team: TeamId.of('last'),
      expiresAt: new Date(NOW.getTime() + 4 * 60_000),
    });
    const { pass } = passes([...silentTeams(5), last], () => 0.25);

    expect(await pass()).toEqual(['silent_0', 'silent_1', 'silent_2']);
    expect(await pass()).toEqual(['silent_3', 'silent_4', 'last']);
  });

  it('comes to every connection in turn, however many others wait', async () => {
    const { pass } = passes(silentTeams(11), () => 0.25);
    const asked = new Set<string>();

    for (let passed = 0; passed < 4; passed += 1) {
      (await pass()).forEach((each) => asked.add(each));
    }

    expect(asked.size).toBe(11);
  });

  it('begins no other connection once it is stopping', async () => {
    let begun = 0;
    const { pass } = passes(silentTeams(5), () => {
      begun += 1;
      return 0;
    });

    expect(await pass(() => begun >= 1)).toHaveLength(3);
    expect(await pass(() => true)).toEqual([]);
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
      (stored: IntegrationConnection) => stored.refreshFailedFor(stored, NOW),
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

  const clientOf = (id: string, token = AGREED_TO) =>
    JSON.stringify({
      slack: {
        id,
        secret: 's-1',
        issuer: 'https://login.example',
        authorize: 'https://login.example/authorize',
        token,
      },
    });

  const discovering = (configured = clientOf('c-1')) => {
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
      inAPass: async () => {
        const info = vi.fn();

        await new RefreshConnections(
          connections,
          refresh,
          clock,
          { warn: vi.fn(), info, error: vi.fn(), debug: vi.fn() },
          entriesApart(() => now).apart,
        ).refresh();

        return info;
      },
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

  it('says so in the log when a pass meets it', async () => {
    const { inAPass, refuses } = discovering();
    refuses();

    expect(await inAPass()).toHaveBeenCalledWith(
      { team: 'team_1', integration: 'slack', owner: 'team' },
      'Did not refresh a connection whose server names another token address now',
    );
  });

  it('asks to connect again once the token is over and the agreed address refuses', async () => {
    const { ahead, stored, refuses, runOut } = discovering();
    refuses();
    runOut();

    expect(await ahead()).toBe('moved-token-url');
    expect((await stored()).usable).toBe(false);
  });

  it('keeps a connection whose configured client names no addresses, also once the token is over', async () => {
    const { ahead, stored, sentTo, runOut } = discovering(
      '{"slack":{"id":"c-1","secret":"s-1"}}',
    );
    runOut();

    expect(await ahead()).toBe('no-client');
    expect(sentTo).toEqual([]);
    expect(await stored()).toMatchObject({ usable: true, refreshClaim: null });
  });

  it('keeps such a connection also where the service refused the token itself', async () => {
    const { afterUnauthorized, stored, sentTo } = discovering(
      '{"slack":{"id":"c-1","secret":"s-1"}}',
    );

    expect(await afterUnauthorized()).toBeNull();
    expect(sentTo).toEqual([]);
    expect(await stored()).toMatchObject({ usable: true, refreshClaim: null });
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
      'the client is for another address than the agreed one',
      clientOf('c-1', ODD),
    ],
    ['the connection was made through another client', clientOf('c-2')],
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
