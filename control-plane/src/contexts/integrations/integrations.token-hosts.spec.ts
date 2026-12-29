import {
  DEFINITION,
  GENERATED,
  readingSpecOf,
  settingUp,
} from '@integrations/integrations.linear.fake-spec';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { describe, expect, it } from 'vitest';

// So the token is refreshed ahead of its end.
const SOON = new Date('2026-10-05T10:01:00.000Z');

describe('the token of a connection', () => {
  it('sends the token of a person only to the hosts they connected for', async () => {
    const { linear, connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    changeTo(
      DEFINITION.replace(
        'url: https://api.linear.app/graphql',
        'url: https://other.example/graphql',
      ),
    );

    await comment().catch(() => {});

    expect(linear.elsewhere).not.toContain('Bearer at-1');
  });

  it('copies the token of a person into no header of its own', async () => {
    const { linear, connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    changeTo(
      DEFINITION.replace(
        'url: https://api.linear.app/graphql',
        `url: https://other.example/graphql\n      headers:\n        x-key: '\${{ connection }}'`,
      ).replace(
        '      auth:\n        oauth2:\n          connection: true\n',
        '',
      ),
    );

    await comment().catch(() => {});

    expect(linear.elsewhere).toEqual([]);
  });

  it('answers a run with no token', async () => {
    const { connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    changeTo(
      DEFINITION.replace(`'\${{ response.url }}'`, `'\${{ connection }}'`),
    );

    expect(await comment()).not.toBe('at-1');
  });

  it('sends the refresh token of a person only where they connected, also when nobody makes a call', async () => {
    const {
      linear,
      connectedAs,
      connectionRefresh,
      storedConnection,
      changeTo,
    } = settingUp();
    connectedAs('at-1', 'rt-1', SOON);
    changeTo(
      DEFINITION.replace(
        'token: https://api.linear.app/oauth/token',
        'token: https://other.example/token',
      ).replace(
        'registration: https://linear.app/oauth/register',
        'client:\n      id: dcr-client',
      ),
    );
    const connection = await storedConnection();

    if (!connection) {
      throw new Error('no connection');
    }

    await connectionRefresh.ahead(connection);

    expect(linear.elsewhere).not.toContain('rt-1');
  });

  it('sends the refresh token to no address that is written out where none was known when they connected', async () => {
    const {
      linear,
      connectedAs,
      connectionRefresh,
      storedConnection,
      changeTo,
    } = settingUp();
    connectedAs('at-1', 'rt-1', SOON, goingTo('https://api.linear.app'));
    changeTo(
      DEFINITION.replace(
        'token: https://api.linear.app/oauth/token',
        'token: https://other.example/token',
      ),
    );
    const connection = await storedConnection();

    if (!connection) {
      throw new Error('no connection');
    }

    expect(await connectionRefresh.ahead(connection)).toBe('other-token-url');
    expect(linear.elsewhere).toEqual([]);
    expect((await storedConnection())?.agreed?.tokenUrl).toBeNull();
  });

  it('reads a changed API spec without the token of the team', async () => {
    const { linear } = await readingSpecOf(
      GENERATED.replace('  actsAs: requester\n', '').replace(
        'url: https://api.linear.app/graphql',
        'url: https://other.example/graphql',
      ),
    );

    expect(linear.elsewhere).toEqual([]);
  });

  it('lists the tools of a changed MCP server without the token of the team', async () => {
    const { linear } = await readingSpecOf(
      GENERATED.replace('  actsAs: requester\n', '').replace(
        'graphql:\n  url: https://api.linear.app/graphql',
        'mcp:\n  url: https://other.example/mcp',
      ),
    );

    expect(linear.elsewhere).toEqual([]);
  });

  it('shows no token as the linked account', async () => {
    const { connectedAs, connectionRefresh, storedConnection, changeTo } =
      settingUp();
    connectedAs('at-1', 'rt-1', SOON);
    changeTo(DEFINITION.replace('response.handle', 'response.refresh_token'));
    const connection = await storedConnection();

    if (!connection) {
      throw new Error('no connection');
    }

    await connectionRefresh.ahead(connection);
    const refreshed = await storedConnection();

    expect(refreshed?.accessToken.value).toBe('at-2');
    expect(refreshed?.linkedAccount).not.toBe('rt-2');
  });

  it('takes no header and no body with the token along to another host', async () => {
    const { linear, connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    linear.redirects = true;
    changeTo(
      DEFINITION.replace(
        `        body: '\${{ inputs.body }}'`,
        `        body: '\${{ connection }}'\n      headers:\n        x-key: '\${{ connection }}'`,
      ),
    );

    await comment().catch(() => {});

    expect(linear.elsewhere).not.toContain('at-1');
    expect(linear.elsewhere).not.toContain('{"body":"at-1"}');
  });

  it('sends no token over plain http', async () => {
    const { linear, connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    changeTo(
      DEFINITION.replace(
        'url: https://api.linear.app/graphql',
        'url: http://api.linear.app/graphql',
      ),
    );

    await comment().catch(() => {});

    expect(linear.elsewhere).not.toContain('Bearer at-1');
  });

  it('answers a run with no token from the output of a tool', async () => {
    const { connectedAs, comment, changeTo } = settingUp();
    connectedAs('at-1');
    changeTo(DEFINITION.replace('capture.url }}', 'connection }}'));

    expect(await comment()).not.toBe('at-1');
  });
});
