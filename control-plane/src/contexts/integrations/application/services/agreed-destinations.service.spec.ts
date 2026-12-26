import type {
  DefinedIntegration,
  DefinedIntegrationsPort,
} from '@integrations/application/ports/defined-integrations.port';
import type { IntegrationRuntimePort } from '@integrations/application/ports/integration-runtime.port';
import { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import type { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import type { OAuth2ClientRegistrationRepository } from '@integrations/domain/repositories/oauth2-client-registration.repository';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { AuthorizationServer } from '@integrations/domain/value-objects/authorization-server.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { InMemoryIntegrationConnections } from '@integrations/integrations.connections.fake-spec';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const TEAM = TeamId.of('team_1');
const CHAT = IntegrationKey.of('chat');
const ADA = ConnectionOwner.person(UserId.of('ada'));
const TOKEN_URL = 'https://auth.chat.example/token';
const WRITTEN = TokenDestinations.of({
  origins: ['https://api.chat.example'],
  tokenUrl: TOKEN_URL,
});

const connectedAs = (
  owner: ConnectionOwner,
  agreed: TokenDestinations | null = null,
  integration = CHAT,
  teamId = TEAM,
) =>
  IntegrationConnection.rehydrate({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId,
    integration,
    owner,
    client: OAuth2ClientId.of('client_1'),
    accessToken: AccessToken.of('at-1'),
    refreshToken: null,
    expiresAt: null,
    scopes: [],
    linkedAccount: null,
    refreshFailedAt: null,
    refreshClaim: null,
    agreed,
    connectedAt: new Date('2026-09-01T00:00:00.000Z'),
    version: 1,
  });

const deciding = (given: { registeredAs?: string } = {}) => {
  const connections = new InMemoryIntegrationConnections();
  const warn = vi.fn();
  const error = vi.fn();
  const now: { defined: boolean; goesTo: TokenDestinations | null } = {
    defined: true,
    goesTo: WRITTEN,
  };
  const ofTeam = vi.fn<DefinedIntegrationsPort['ofTeam']>(async () =>
    now.defined ? [partial<DefinedIntegration>({ integration: 'chat' })] : [],
  );
  const destinations = new AgreedDestinations(
    connections,
    partial<OAuth2ClientRegistrationRepository>({
      of: async () =>
        given.registeredAs === undefined
          ? null
          : partial<OAuth2ClientRegistration>({
              clientId: OAuth2ClientId.of(given.registeredAs),
              server: AuthorizationServer.of({
                issuer: 'https://auth.chat.example',
                authorize: 'https://auth.chat.example/authorize',
                token: TOKEN_URL,
              }),
            }),
    }),
    partial<DefinedIntegrationsPort>({ ofTeam }),
    partial<IntegrationRuntimePort>({
      integrations: () =>
        now.defined && now.goesTo
          ? [
              Integration.of({
                key: CHAT,
                apiSpecs: ['mcp'],
                name: 'Chat',
                connectsOver: 'oauth2',
                tokenGoesTo: now.goesTo,
              }),
            ]
          : [],
    }),
    partial<LoggerPort>({ warn, error }),
  );
  const agreed = async (owner = ADA) =>
    (await connections.of(TEAM, CHAT, owner))?.agreed ?? null;

  return { connections, destinations, now, agreed, warn, error, ofTeam };
};

describe('AgreedDestinations', () => {
  it('takes what the definition uses at that moment, and keeps it when the definition changes', async () => {
    const { connections, destinations, now, agreed } = deciding();
    connections.add(connectedAs(ADA));

    await destinations.settleAll();
    now.goesTo = goingTo('https://other.example');

    expect((await agreed())?.equals(WRITTEN)).toBe(true);
    expect(
      (await destinations.of(connectedAs(ADA, await agreed()))).equals(WRITTEN),
    ).toBe(true);
  });

  it('decides a connection that a server of the old version stored later, when it is used', async () => {
    const { connections, destinations, agreed } = deciding();
    await destinations.settleAll();
    connections.add(connectedAs(ADA));

    expect((await destinations.of(connectedAs(ADA))).equals(WRITTEN)).toBe(
      true,
    );
    expect((await agreed())?.equals(WRITTEN)).toBe(true);
  });

  it('takes over from a run that was cut off half way', async () => {
    const { connections, destinations, agreed } = deciding();
    const before = goingTo('https://before.example');
    connections.add(connectedAs(ConnectionOwner.team(), before));
    connections.add(connectedAs(ADA));

    await destinations.settleAll();

    expect((await agreed(ConnectionOwner.team()))?.equals(before)).toBe(true);
    expect((await agreed())?.equals(WRITTEN)).toBe(true);
  });

  it('goes on to the next connection when one cannot be stored', async () => {
    const { connections, destinations, agreed, error } = deciding();
    connections.add(connectedAs(ConnectionOwner.team()));
    connections.add(connectedAs(ADA));
    connections.unwritable.add(ConnectionOwner.team().key);

    expect(await destinations.settleAll()).toEqual({ decided: 1, left: 1 });

    expect(error).toHaveBeenCalledOnce();
    expect(await agreed(ConnectionOwner.team())).toBeNull();
    expect((await agreed())?.equals(WRITTEN)).toBe(true);
  });

  it('keeps what the owner agreed to where they connect again meanwhile', async () => {
    const { connections, destinations, agreed } = deciding();
    const again = goingTo('https://again.example');
    connections.add(connectedAs(ADA, again));

    const settled = await destinations.settled(connectedAs(ADA));

    expect(settled.agreed?.equals(again)).toBe(true);
    expect((await agreed())?.equals(again)).toBe(true);
  });

  it('reads the definitions of a team once for all its connections', async () => {
    const { connections, destinations, ofTeam } = deciding();
    connections.add(connectedAs(ConnectionOwner.team()));
    connections.add(connectedAs(ADA));
    connections.add(connectedAs(ADA, null, CHAT, TeamId.of('team_2')));

    expect(await destinations.settleAll()).toEqual({ decided: 3, left: 0 });
    expect(ofTeam.mock.calls.map(([team]) => team.value)).toEqual([
      'team_1',
      'team_2',
    ]);
  });

  it('leaves the other integrations of the team alone when one changes', async () => {
    const { connections, destinations, now, agreed } = deciding();
    const wiki = IntegrationKey.of('wiki');
    connections.add(connectedAs(ADA));
    connections.add(connectedAs(ADA, null, wiki));
    now.goesTo = null;

    await destinations.settleBeforeChangeOf(TEAM, wiki);

    expect(await agreed()).toBeNull();
    expect((await connections.of(TEAM, wiki, ADA))?.agreed).not.toBeNull();
  });

  it('reads nothing before a change where all is decided', async () => {
    const { connections, destinations, ofTeam } = deciding();
    connections.add(connectedAs(ADA, WRITTEN));

    await destinations.settleBeforeChangeOf(TEAM, CHAT);

    expect(ofTeam).not.toHaveBeenCalled();
  });

  it('agrees to nothing where the integration is gone, also when it is made again', async () => {
    const { connections, destinations, now } = deciding();
    connections.add(connectedAs(ADA));
    now.defined = false;

    await destinations.settleAll();
    now.defined = true;
    const stored = await connections.of(TEAM, CHAT, ADA);

    expect(stored?.agreed?.equals(TokenDestinations.nowhere())).toBe(true);
    expect(stored?.agreed?.allowRefreshAt(TOKEN_URL, null)).toBe(false);
  });

  it('sends the token nowhere while the definition cannot be read, and says so', async () => {
    const { connections, destinations, now, agreed, warn } = deciding();
    connections.add(connectedAs(ADA));
    now.goesTo = null;

    expect(
      (await destinations.of(connectedAs(ADA))).equals(
        TokenDestinations.nowhere(),
      ),
    ).toBe(true);
    expect(await agreed()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('agrees to nothing that comes after a definition which cannot be read', async () => {
    const { connections, destinations, now, agreed } = deciding();
    connections.add(connectedAs(ADA));
    now.goesTo = null;

    await destinations.settleBeforeChangeOf(TEAM, CHAT);

    expect((await agreed())?.equals(TokenDestinations.nowhere())).toBe(true);
  });

  it('takes the token address of a server that is discovered from the client the connection was made through', async () => {
    const { connections, destinations, now, agreed } = deciding({
      registeredAs: 'client_1',
    });
    now.goesTo = goingTo('https://mcp.chat.example');
    connections.add(connectedAs(ADA));

    await destinations.settleAll();

    expect((await agreed())?.tokenUrl).toBe(TOKEN_URL);
  });

  it('leaves the token address open where the stored client is another one', async () => {
    const { connections, destinations, now, agreed } = deciding({
      registeredAs: 'client_2',
    });
    now.goesTo = goingTo('https://mcp.chat.example');
    connections.add(connectedAs(ADA));

    await destinations.settleAll();

    expect((await agreed())?.tokenUrl).toBeNull();
  });

  describe('while another server writes the same connection', () => {
    const touched = (connections: InMemoryIntegrationConnections) => () =>
      connections.bump(TEAM, CHAT, ADA);

    it.each([
      ['at the start', (it: AgreedDestinations) => it.settleAll()],
      ['when it is used', (it: AgreedDestinations) => it.of(connectedAs(ADA))],
      [
        'before a change',
        (it: AgreedDestinations) => it.settleBeforeChangeOf(TEAM, CHAT),
      ],
    ])('reads it again and decides it %s', async (_when, settle) => {
      const { connections, destinations, agreed } = deciding();
      connections.add(connectedAs(ADA));
      connections.beforeNextAgree(touched(connections), touched(connections));

      await settle(destinations);

      expect((await agreed())?.equals(WRITTEN)).toBe(true);
    });

    it('takes the definition as it is when it tries again', async () => {
      const { connections, destinations, now, agreed } = deciding();
      const moved = goingTo('https://moved.example');
      connections.add(connectedAs(ADA));
      connections.beforeNextAgree(() => {
        now.goesTo = moved;
        connections.bump(TEAM, CHAT, ADA);
      });

      expect(await destinations.settleAll()).toEqual({ decided: 1, left: 0 });

      expect((await agreed())?.equals(moved)).toBe(true);
    });

    it('keeps what its owner agreed to by connecting again', async () => {
      const { connections, destinations, agreed } = deciding();
      const again = goingTo('https://again.example');
      connections.add(connectedAs(ADA));
      connections.beforeNextAgree(() =>
        connections.add(connectedAs(ADA, again)),
      );

      expect(await destinations.settleAll()).toEqual({ decided: 1, left: 0 });

      expect((await agreed())?.equals(again)).toBe(true);
    });

    it('leaves it for later at the start when the other server does not stop, and sends its token nowhere until then', async () => {
      const { connections, destinations, agreed } = deciding();
      connections.add(connectedAs(ADA));
      connections.beforeNextAgree(
        ...Array.from({ length: 10 }, () => touched(connections)),
      );

      expect(await destinations.settleAll()).toEqual({ decided: 0, left: 1 });
      expect(
        (await destinations.of(connectedAs(ADA))).equals(
          TokenDestinations.nowhere(),
        ),
      ).toBe(true);
      expect(await agreed()).toBeNull();
    });

    it('refuses the change of the definition when the other server does not stop', async () => {
      const { connections, destinations } = deciding();
      connections.add(connectedAs(ADA));
      connections.beforeNextAgree(
        ...Array.from({ length: 5 }, () => touched(connections)),
      );

      await expect(
        destinations.settleBeforeChangeOf(TEAM, CHAT),
      ).rejects.toMatchObject({
        kind: 'conflict',
        message: expect.stringContaining('chat') as unknown,
      });
    });
  });
});
