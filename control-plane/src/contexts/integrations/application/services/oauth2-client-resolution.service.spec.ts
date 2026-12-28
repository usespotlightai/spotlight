import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { OAuth2ClientResolution } from '@integrations/application/services/oauth2-client-resolution.service';
import type { OAuth2ClientRegistration } from '@integrations/domain/aggregates/oauth2-client-registration.aggregate';
import { AuthorizationServer } from '@integrations/domain/value-objects/authorization-server.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Clients } from '@integrations/infrastructure/integrations/oauth2-clients';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const TEAM = TeamId.of('team_1');
const TRACKER = IntegrationKey.of('tracker');
const REGISTRATION = 'https://auth.tracker.example/register';

const server = (token = 'https://auth.tracker.example/token') =>
  AuthorizationServer.of({
    issuer: 'https://auth.tracker.example',
    authorize: 'https://auth.tracker.example/authorize',
    token,
  });

const ADDRESSES = {
  authorize: 'https://auth.tracker.example/authorize',
  token: 'https://auth.tracker.example/token',
};

const configuredWith = (over: object = {}) =>
  JSON.stringify({
    tracker: { id: 'c-1', secret: 's-1', ...ADDRESSES, ...over },
  });

const at = (discovered: AuthorizationServer | null) => ({
  server: discovered,
  authorize: discovered?.authorize ?? ADDRESSES.authorize,
  token: discovered?.token ?? ADDRESSES.token,
});

const resolving = (configured = '{}') => {
  let stored: OAuth2ClientRegistration | null = null;
  let registered = 0;
  const register = vi.fn<
    () => Promise<{
      clientId: OAuth2ClientId;
      clientSecret: null;
      secretExpiresAt: null;
    } | null>
  >(async () => ({
    clientId: OAuth2ClientId.of(`client-${(registered += 1)}`),
    clientSecret: null,
    secretExpiresAt: null,
  }));
  const sentTo = vi.fn(
    async (_workspace: WorkspaceId, secret: SecretName, _url: string) =>
      secret.value === 'TRACKER_CLIENT_SECRET' ? 'own-secret' : 'other',
  );
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies LoggerPort;
  const clients = new OAuth2ClientResolution(
    OAuth2Clients.from(configured),
    {
      of: async () => stored,
      save: async (registration: OAuth2ClientRegistration) => {
        stored = registration;
      },
      removeOfTeam: async () => {},
    },
    { register },
    {
      find: async (id: TeamId) => ({
        id,
        workspaceId: WorkspaceId.of('ws_1'),
        key: 'platform',
        name: 'Platform',
        members: [],
      }),
      inWorkspace: async () => [],
    } satisfies TeamDirectoryPort,
    partial<ClockPort>({ now: () => new Date('2026-10-05T10:00:00.000Z') }),
    'https://app.example/api/integrations/oauth/callback',
    logger,
    { sentTo },
  );

  return { clients, register, logger, sentTo };
};

const OWN = {
  id: 'own-client',
  secret: SecretName.of('TRACKER_CLIENT_SECRET'),
  token: 'https://tracker.example/oauth/token',
};

describe('OAuth2ClientResolution', () => {
  it('uses the team’s own client before a configured one or a registration', async () => {
    const { clients, register, sentTo, logger } = resolving(configuredWith());
    const own = { id: 'own-client', secret: 'own-secret' };

    await expect(
      clients.clientFor(TEAM, TRACKER, {
        own: OWN,
        endpoint: REGISTRATION,
        ...at(server()),
      }),
    ).resolves.toEqual(own);
    await expect(
      clients.existingFor(TEAM, TRACKER, { own: OWN, ...at(null) }),
    ).resolves.toEqual(own);
    expect(sentTo).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      SecretName.of('TRACKER_CLIENT_SECRET'),
      'https://tracker.example/oauth/token',
    );
    expect(register).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads no secret for a team’s own public client', async () => {
    const { clients, sentTo } = resolving();

    await expect(
      clients.clientFor(TEAM, TRACKER, {
        own: {
          id: 'public-client',
          secret: null,
          token: 'https://tracker.example/oauth/token',
        },
        endpoint: null,
        ...at(null),
      }),
    ).resolves.toEqual({ id: 'public-client', secret: null });
    expect(sentTo).not.toHaveBeenCalled();
  });

  it('uses a client registered with one authorization server only for that server', async () => {
    const { clients } = resolving();

    await expect(
      clients.clientFor(TEAM, TRACKER, {
        own: null,
        endpoint: REGISTRATION,
        ...at(server()),
      }),
    ).resolves.toEqual({ id: 'client-1', secret: null });
    await expect(
      clients.existingFor(TEAM, TRACKER, { own: null, ...at(server()) }),
    ).resolves.toEqual({
      id: 'client-1',
      secret: null,
    });
    await expect(
      clients.existingFor(TEAM, TRACKER, {
        own: null,
        ...at(server('https://evil.example/token')),
      }),
    ).resolves.toBeNull();
    await expect(
      clients.existingFor(TEAM, TRACKER, { own: null, ...at(null) }),
    ).resolves.toBeNull();
  });

  it('still has the registration for the address it was made for, also where the server names another one now', async () => {
    const { clients } = resolving();
    await clients.clientFor(TEAM, TRACKER, {
      own: null,
      endpoint: REGISTRATION,
      ...at(server()),
    });

    await expect(
      clients.existingAt(TEAM, TRACKER, 'https://auth.tracker.example/token'),
    ).resolves.toEqual({ id: 'client-1', secret: null });
    await expect(
      clients.existingAt(TEAM, TRACKER, 'https://evil.example/token'),
    ).resolves.toBeNull();
  });

  it('has the configured client for an address that was agreed to, and none where nobody registered', async () => {
    const configured = resolving(configuredWith());

    await expect(
      configured.clients.existingAt(TEAM, TRACKER, server().token),
    ).resolves.toEqual({ id: 'c-1', secret: 's-1' });
    await expect(
      resolving().clients.existingAt(TEAM, TRACKER, server().token),
    ).resolves.toBeNull();
  });

  it('has no configured client for a token address that it was not issued for', async () => {
    const { clients } = resolving(
      configuredWith({ issuer: 'https://auth.tracker.example' }),
    );

    await expect(
      clients.existingAt(TEAM, TRACKER, 'https://evil.example/token'),
    ).resolves.toBeNull();
  });

  it('registers again when the server discovered moved', async () => {
    const { clients, register } = resolving();

    await clients.clientFor(TEAM, TRACKER, {
      own: null,
      endpoint: REGISTRATION,
      ...at(server()),
    });
    await clients.clientFor(TEAM, TRACKER, {
      own: null,
      endpoint: REGISTRATION,
      ...at(server('https://auth.tracker.example/v2/token')),
    });

    expect(register).toHaveBeenCalledTimes(2);
  });

  it('uses a configured client for a discovered server only when it names the same issuer', async () => {
    const bound = resolving(
      configuredWith({ issuer: 'https://auth.tracker.example' }),
    );
    const unbound = resolving(configuredWith());

    await expect(
      bound.clients.clientFor(TEAM, TRACKER, {
        own: null,
        endpoint: REGISTRATION,
        ...at(server()),
      }),
    ).resolves.toEqual({ id: 'c-1', secret: 's-1' });
    expect(bound.logger.warn).not.toHaveBeenCalled();
    await expect(
      unbound.clients.clientFor(TEAM, TRACKER, {
        own: null,
        endpoint: REGISTRATION,
        ...at(server()),
      }),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message:
        'Integration tracker has no OAuth2 client for its authorization server.',
    });
    expect(unbound.logger.warn).toHaveBeenCalledExactlyOnceWith(
      {
        integration: 'tracker',
        refusal: 'other-issuer',
        issuer: 'https://auth.tracker.example',
        ...ADDRESSES,
      },
      'Did not use the OAUTH_CLIENTS entry for the integration',
    );
    await expect(
      unbound.clients.existingFor(TEAM, TRACKER, { own: null, ...at(null) }),
    ).resolves.toEqual({ id: 'c-1', secret: 's-1' });
    expect(unbound.register).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a written token address other than its own',
      configuredWith(),
      { ...at(null), token: 'https://evil.example/token' },
      'other-addresses',
      'The OAuth2 client for integration tracker is for another authorize or token address.',
    ],
    [
      'a written authorize address other than its own',
      configuredWith(),
      { ...at(null), authorize: 'https://evil.example/authorize' },
      'other-addresses',
      'The OAuth2 client for integration tracker is for another authorize or token address.',
    ],
    [
      'a discovered server with the same issuer and another token address',
      configuredWith({ issuer: 'https://auth.tracker.example' }),
      at(server('https://evil.example/token')),
      'other-addresses',
      'The OAuth2 client for integration tracker is for another authorize or token address.',
    ],
    [
      'any address where it names none itself',
      '{"tracker":{"id":"c-1","secret":"s-1"}}',
      at(null),
      'no-addresses',
      'The OAuth2 client for integration tracker has no authorize and token address.',
    ],
    [
      'any address where it names only its issuer',
      '{"tracker":{"id":"c-1","secret":"s-1","issuer":"https://auth.tracker.example"}}',
      at(server()),
      'no-addresses',
      'The OAuth2 client for integration tracker has no authorize and token address.',
    ],
  ])(
    'refuses a configured client for %s, and registers no other one',
    async (_what, configured, source, refusal, message) => {
      const { clients, register, logger } = resolving(configured);

      await expect(
        clients.clientFor(TEAM, TRACKER, {
          own: null,
          endpoint: REGISTRATION,
          ...source,
        }),
      ).rejects.toMatchObject({ kind: 'invalid', message });
      await expect(
        clients.existingFor(TEAM, TRACKER, { own: null, ...source }),
      ).resolves.toBeNull();
      expect(register).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ integration: 'tracker', refusal }),
        'Did not use the OAUTH_CLIENTS entry for the integration',
      );
    },
  );

  it('says that the configured client names no addresses, also for an agreed address', async () => {
    const { clients } = resolving('{"tracker":{"id":"c-1","secret":"s-1"}}');

    await expect(
      clients.existingAt(TEAM, TRACKER, ADDRESSES.token),
    ).resolves.toBe('unbound');
  });

  it('refuses, and asks operators for an OAUTH_CLIENTS entry, where the integration offers no registration', async () => {
    const { clients, register, logger } = resolving();

    await expect(
      clients.clientFor(TEAM, TRACKER, {
        own: null,
        endpoint: null,
        ...at(server()),
      }),
    ).rejects.toMatchObject({
      kind: 'invalid',
      message: 'Integration tracker has no OAuth2 client.',
    });
    expect(register).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      { integration: 'tracker' },
      'No OAUTH_CLIENTS entry for the integration',
    );
  });

  it('says so where the registration endpoint registers no client', async () => {
    const { clients, register } = resolving();
    register.mockResolvedValueOnce(null);

    await expect(
      clients.clientFor(TEAM, TRACKER, {
        own: null,
        endpoint: REGISTRATION,
        ...at(server()),
      }),
    ).rejects.toMatchObject({
      kind: 'upstream-error',
      message: 'Client registration for integration tracker failed.',
    });
  });
});
