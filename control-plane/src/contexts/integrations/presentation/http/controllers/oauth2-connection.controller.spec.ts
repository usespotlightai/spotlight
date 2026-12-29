import { BeginOAuth2ConnectionCommand } from '@integrations/application/commands/begin-oauth2-connection.command';
import { FinishOAuth2ConnectionCommand } from '@integrations/application/commands/finish-oauth2-connection.command';
import type { ConnectionOfferDto } from '@integrations/application/dto/connection-offer.dto';
import { ReadConnectionOfferQuery } from '@integrations/application/queries/read-connection-offer.query';
import {
  FAILED_REDIRECT,
  OAuth2ConnectionController,
  type Redirectable,
} from '@integrations/presentation/http/controllers/oauth2-connection.controller';
import {
  OAUTH2_NONCE_COOKIE,
  OAuth2NonceCookie,
} from '@integrations/presentation/http/oauth2-nonce-cookie';
import type { CommandBus, QueryBus } from '@nestjs/cqrs';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, type Mock, vi } from 'vitest';

const ADMIN: AuthenticatedUser = {
  id: 'user_1',
  email: 'admin@example.com',
  name: 'Admin',
};

const EXPIRES = new Date('2026-09-07T10:10:00.000Z');

const answering = () => {
  const redirect = vi.fn();
  const cookie = vi.fn();
  const clearCookie = vi.fn();

  return {
    response: { redirect, cookie, clearCookie } satisfies Redirectable,
    redirect,
    cookie,
    clearCookie,
  };
};

const sent = <C>(
  execute: Mock<(command: object) => Promise<unknown>>,
  type: new (...args: never[]) => C,
): C => {
  const command = execute.mock.calls[0]?.[0];

  if (!(command instanceof type)) {
    throw new Error(`expected a ${type.name}`);
  }

  return command;
};

const OFFER: ConnectionOfferDto = {
  integration: 'slack',
  name: 'Slack',
  owner: 'person',
  changedBy: 'Alice',
  changedAt: new Date('2026-10-05T10:00:00.000Z'),
  servers: [{ origin: 'https://slack.com', added: true }],
  authorizeUrl: 'https://slack.com/oauth/authorize',
  tokenUrl: 'https://slack.com/api/oauth.v2.access',
  tokenUrlAdded: false,
  scopes: ['chat:write'],
};

const controlling = (viewer: AuthenticatedUser | null = ADMIN) => {
  const execute = vi.fn(async (command: object) =>
    'state' in command
      ? 'https://app.example/landing'
      : {
          url: 'https://slack.com/oauth',
          nonce: 'n-1',
          expiresAt: EXPIRES,
        },
  );

  const read = vi.fn(async () => OFFER);
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies LoggerPort;

  return {
    controller: new OAuth2ConnectionController(
      partial<CommandBus>({ execute }),
      partial<QueryBus>({ execute: read }),
      new OAuth2NonceCookie(),
      logger,
    ),
    viewer,
    execute,
    read,
    logger,
  };
};

const withCookie = (value: string) => ({
  headers: { cookie: `other=1; ${OAUTH2_NONCE_COOKIE}=${value}` },
});

describe('OAuth2ConnectionController', () => {
  it('reads where the access goes for the person who asks', async () => {
    const { controller, read } = controlling();

    expect(
      await controller.offer('team_1', 'slack', 'requester', ADMIN),
    ).toEqual({ ...OFFER, changedAt: '2026-10-05T10:00:00.000Z' });
    expect(read).toHaveBeenCalledWith(
      new ReadConnectionOfferQuery('team_1', 'slack', ADMIN.id, 'requester'),
    );
  });

  it('passes on the servers the person agreed to, and takes nothing but web addresses', async () => {
    const { controller, execute } = controlling();
    const { response } = answering();
    const agreed = {
      servers: ['https://slack.com'],
      tokenUrl: 'https://slack.com/api/oauth.v2.access',
    };

    await controller.connect('team_1', 'slack', ADMIN, response, { agreed });

    expect(sent(execute, BeginOAuth2ConnectionCommand).agreed).toEqual(agreed);
    await expect(
      controller.connect('team_1', 'slack', ADMIN, response, {
        agreed: { ...agreed, servers: ['file:///etc/hosts'] },
      }),
    ).rejects.toThrow('must name web addresses');
  });

  it('sets the nonce in a cookie only the callback can read', async () => {
    const { controller } = controlling();
    const { response, cookie } = answering();

    const started = await controller.connect(
      'team_1',
      'slack',
      ADMIN,
      response,
    );

    expect(started.url).toBe('https://slack.com/oauth');
    expect(cookie).toHaveBeenCalledWith(OAUTH2_NONCE_COOKIE, 'n-1', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api/integrations/oauth/callback',
      expires: EXPIRES,
    });
  });

  it('finishes with the cookie nonce and the signed-in person, clearing the cookie', async () => {
    const { controller, execute, viewer } = controlling();
    const { response, redirect, clearCookie } = answering();

    await controller.callback(
      's',
      'c',
      undefined,
      withCookie('n-1'),
      response,
      viewer,
    );

    const finish = sent(execute, FinishOAuth2ConnectionCommand);
    expect(finish.nonce).toBe('n-1');
    expect(finish.viewerId).toBe('user_1');
    expect(clearCookie).toHaveBeenCalledWith(
      OAUTH2_NONCE_COOKIE,
      expect.objectContaining({ path: '/api/integrations/oauth/callback' }),
    );
    expect(redirect).toHaveBeenCalledWith('https://app.example/landing');
  });

  it('rejects a browser that brought no nonce cookie', async () => {
    const { controller, execute, viewer, logger } = controlling();
    const { response, redirect } = answering();

    await controller.callback(
      's',
      'c',
      undefined,
      { headers: {} },
      response,
      viewer,
    );

    expect(execute).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(FAILED_REDIRECT);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'no-nonce-cookie', providerError: undefined },
      'Did not finish an OAuth2 connection',
    );
  });

  it('rejects a browser with no session', async () => {
    const { controller, execute, viewer, logger } = controlling(null);
    const { response, redirect } = answering();

    await controller.callback(
      's',
      'c',
      undefined,
      withCookie('n-1'),
      response,
      viewer,
    );

    expect(execute).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(FAILED_REDIRECT);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'signed-out', providerError: undefined },
      'Did not finish an OAuth2 connection',
    );
  });

  it('says what the service answered when it sends no code back', async () => {
    const { controller, execute, viewer, logger } = controlling();
    const { response, redirect } = answering();

    await controller.callback(
      's',
      undefined,
      'access_denied',
      withCookie('n-1'),
      response,
      viewer,
    );

    expect(execute).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(FAILED_REDIRECT);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'provider-error', providerError: 'access_denied' },
      'Did not finish an OAuth2 connection',
    );
  });

  it('logs no error text that is not an OAuth2 error code', async () => {
    const { controller, viewer, logger } = controlling();
    const { response } = answering();

    await controller.callback(
      's',
      undefined,
      'Bearer secret-value',
      withCookie('n-1'),
      response,
      viewer,
    );

    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'provider-error', providerError: undefined },
      'Did not finish an OAuth2 connection',
    );
  });

  it('fails on a service error even when a code comes with it', async () => {
    const { controller, execute, viewer, logger } = controlling();
    const { response, redirect } = answering();

    await controller.callback(
      's',
      'c',
      'server_error',
      withCookie('n-1'),
      response,
      viewer,
    );

    expect(execute).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(FAILED_REDIRECT);
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'provider-error', providerError: 'server_error' },
      'Did not finish an OAuth2 connection',
    );
  });

  it('says a callback with no code is incomplete', async () => {
    const { controller, execute, viewer, logger } = controlling();
    const { response } = answering();

    await controller.callback(
      's',
      undefined,
      undefined,
      withCookie('n-1'),
      response,
      viewer,
    );

    expect(execute).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledExactlyOnceWith(
      { reason: 'incomplete-callback', providerError: undefined },
      'Did not finish an OAuth2 connection',
    );
  });

  it('leaves whom the connection acts as to the domain unless requested', async () => {
    const { controller, execute } = controlling();

    await controller.connect('team_1', 'slack', ADMIN, answering().response);

    const begin = sent(execute, BeginOAuth2ConnectionCommand);
    expect(begin.actsAs).toBeNull();
    expect(begin.returnTo).toBeNull();
  });

  it('connects the caller’s own account, carrying where to return to', async () => {
    const { controller, execute } = controlling();

    await controller.connect('team_1', 'linear', ADMIN, answering().response, {
      actsAs: 'requester',
      returnTo: '/w/acme/inbox/task_1',
    });

    const begin = sent(execute, BeginOAuth2ConnectionCommand);
    expect(begin.actsAs).toBe('requester');
    expect(begin.returnTo).toBe('/w/acme/inbox/task_1');
  });

  it('denies a connection for anyone but the team or the caller', async () => {
    const { controller, execute } = controlling();

    await expect(
      controller.connect('team_1', 'linear', ADMIN, answering().response, {
        actsAs: 'someone-else',
      }),
    ).rejects.toThrow(
      /A connection must act as team or requester\. Received: someone-else/,
    );
    expect(execute).not.toHaveBeenCalled();
  });
});
