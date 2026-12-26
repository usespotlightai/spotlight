import { createServer, type Server } from 'node:http';

import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import type { Credentials } from '@integrations/application/ports/integration-runtime.port';
import { SpotlightCredentials } from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import {
  McpQuestionUnsupportedError,
  McpUnauthorizedError,
} from '@integrations/infrastructure/mcp/mcp-failures';
import {
  type FakeMcpServer,
  fakeMcpServer,
  portOf,
} from '@integrations/infrastructure/mcp/mcp-server.fake-spec';
import { McpSessions } from '@integrations/infrastructure/mcp/mcp-sessions';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import { errorOf } from '@integrations/integrations.requests.fake-spec';
import { injecting } from '@integrations/integrations.secrets.fake-spec';
import { tokenFor } from '@integrations/integrations.tokens.fake-spec';
import { fieldOf } from '@platform/json/field-of';
import { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import { injectedSecretsOf } from '@secrets/application/contracts/injected-secrets.fake-spec';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const injectingKey = {
  connection: null,
  secrets: [SecretName.of('TRACKER_KEY')],
  credentials: {
    injectedFor: async () =>
      injectedSecretsOf([
        { location: 'query', name: 'key', value: 'k/live', bare: 'k/live' },
      ]),
    standInsFor: async () => InjectedSecrets.none(),
  } as Credentials,
};

const serving = async (
  answer: Parameters<typeof createServer>[1],
): Promise<{ readonly origin: string; readonly server: Server }> => {
  const server = createServer(answer);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    origin: `http://127.0.0.1:${portOf(server)}`,
    server,
  };
};

const injectingNothing = {
  connection: null,
  secrets: [],
  credentials: {
    injectedFor: async () => InjectedSecrets.none(),
    standInsFor: async () => InjectedSecrets.none(),
  } as Credentials,
};

const IDLE_MS = 1_000;

// Fakes only the timers that wait for the idle time; vi.useRealTimers() ends it.
// HTTP keeps the real ones: from undici 7.28 on, fetch waits for a timer before it uses an open connection again.
// These are not spies: restoreMocks restores a spy once more before the next test, and so puts the fake timer back.
const fakeIdleTimers = (): void => {
  const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const fake = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  const idling = new Set<unknown>();

  Reflect.set(
    globalThis,
    'setTimeout',
    (then: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms !== IDLE_MS) {
        return real.set(then, ms, ...args);
      }

      const timer = fake.set(then, ms, ...args);
      idling.add(timer);

      return timer;
    },
  );
  Reflect.set(globalThis, 'clearTimeout', (timer?: NodeJS.Timeout) => {
    (idling.has(timer) ? fake : real).clear(timer);
  });
};

describe('McpSessions', () => {
  let server: FakeMcpServer;
  let sessions: McpSessions;

  beforeEach(async () => {
    server = await fakeMcpServer();
    sessions = new McpSessions(
      allowingOutbound([new URL(server.url).hostname]),
      globalThis.fetch,
    );
  });

  afterEach(async () => {
    sessions.onModuleDestroy();
    await server.close();
  });

  it('lists the tools a server offers, with their schemas and hints', async () => {
    const tools = await sessions.tools(server.url, injectingNothing);

    expect(tools.map((each) => each.name)).toEqual([
      'search_issues',
      'delete_issue',
      'check_policy',
      'ask_first',
    ]);
    expect(tools[0]?.annotations).toEqual({ readOnlyHint: true });
    expect(tools[0]?.inputSchema.required).toEqual(['query']);
  });

  it('keeps one session per connection key, and opens another for another key', async () => {
    const search = (key: string) =>
      sessions.call(
        key,
        server.url,
        'search_issues',
        { query: 'queue' },
        injectingNothing,
      );

    await search('team_1:tracker:team:none');
    await search('team_1:tracker:team:none');
    expect(server.started()).toBe(1);

    await search('team_1:tracker:person:ada:none');
    expect(server.started()).toBe(2);
    expect(server.called).toHaveLength(3);
  });

  it('uses a session of its own for each call in flight, so a question is put down to the call it came in', async () => {
    const key = 'team_1:tracker:team:none';
    const [asking, searching] = await Promise.allSettled([
      sessions.call(key, server.url, 'ask_first', {}, injectingNothing),
      sessions.call(
        key,
        server.url,
        'search_issues',
        { query: 'queue' },
        injectingNothing,
      ),
    ]);

    expect(asking.status).toBe('rejected');
    expect(searching).toMatchObject({
      status: 'fulfilled',
      value: { structuredContent: { issues: [{ id: 'ENG-1' }] } },
    });
    expect(server.started()).toBe(2);
  });

  it('opens no stream for the server to push on, and calls only with POST', async () => {
    await sessions.call(
      'team_1:tracker:team:none',
      server.url,
      'search_issues',
      { query: 'queue' },
      injectingNothing,
    );

    expect(server.received.map((each) => each.method)).not.toContain('GET');
  });

  it('ends the session at the server when it lists, and when a session idles out', async () => {
    fakeIdleTimers();

    try {
      const idling = new McpSessions(
        allowingOutbound([new URL(server.url).hostname]),
        globalThis.fetch,
        IDLE_MS,
      );

      await idling.tools(server.url, injectingNothing);
      await idling.call(
        'team_1:tracker:team:none',
        server.url,
        'search_issues',
        { query: 'queue' },
        injectingNothing,
      );
      const ended = () =>
        server.received.filter((each) => each.method === 'DELETE');

      expect(ended()).toHaveLength(1);
      vi.advanceTimersByTime(IDLE_MS - 1);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(1);

      await vi.waitFor(() => expect(ended()).toHaveLength(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps sessions of one key apart from another server’s', async () => {
    const other = await fakeMcpServer();
    const both = new McpSessions(
      allowingOutbound([
        new URL(server.url).hostname,
        new URL(other.url).hostname,
      ]),
      globalThis.fetch,
    );

    try {
      const search = (url: string) =>
        both.call(
          'team_1:tracker:team:none',
          url,
          'search_issues',
          { query: 'queue' },
          injectingNothing,
        );

      await search(server.url);
      await search(other.url);

      expect(server.started()).toBe(1);
      expect(other.started()).toBe(1);
    } finally {
      both.onModuleDestroy();
      await other.close();
    }
  });

  it('starts again once when the server no longer knows the session', async () => {
    const search = () =>
      sessions.call(
        'team_1:tracker:team:none',
        server.url,
        'search_issues',
        { query: 'queue' },
        injectingNothing,
      );

    await search();
    server.evictSessions();

    await expect(search()).resolves.toMatchObject({
      structuredContent: { issues: [{ id: 'ENG-1' }] },
    });
    expect(server.started()).toBe(2);
  });

  it('closes a session left idle', async () => {
    fakeIdleTimers();

    try {
      const idling = new McpSessions(
        allowingOutbound([new URL(server.url).hostname]),
        globalThis.fetch,
        IDLE_MS,
      );
      const search = () =>
        idling.call(
          'team_1:tracker:team:none',
          server.url,
          'search_issues',
          { query: 'queue' },
          injectingNothing,
        );

      await search();
      vi.advanceTimersByTime(IDLE_MS - 1);
      await search();
      expect(server.started()).toBe(1);

      vi.advanceTimersByTime(IDLE_MS);
      await search();
      expect(server.started()).toBe(2);
      idling.onModuleDestroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails a call the server asks a question in the middle of, saying why', async () => {
    await expect(
      sessions.call(
        'team_1:tracker:team:none',
        server.url,
        'ask_first',
        {},
        injectingNothing,
      ),
    ).rejects.toBeInstanceOf(McpQuestionUnsupportedError);
  });

  it('injects the connection and the secrets only for the server', async () => {
    const injectedFor = vi.fn(async () =>
      injectedSecretsOf([
        {
          location: 'header',
          name: 'x-api-key',
          value: 'tk_live',
          bare: 'tk_live',
        },
      ]),
    );

    await sessions.call(
      'team_1:tracker:team:abc',
      server.url,
      'search_issues',
      { query: 'queue' },
      {
        connection: tokenFor('the-token', server.url),
        secrets: [SecretName.of('TRACKER_KEY')],
        credentials: { injectedFor, standInsFor: vi.fn() },
      },
    );

    expect(server.received.every((each) => nonEmpty(each.authorization))).toBe(
      true,
    );
    expect(server.received[0]).toMatchObject({
      authorization: 'Bearer the-token',
      apiKey: 'tk_live',
    });
    expect(injectedFor).toHaveBeenCalledWith(server.url, [
      SecretName.of('TRACKER_KEY'),
    ]);
  });

  it('calls no server on another port than 443 with a secret', async () => {
    const { injection } = injecting({
      TRACKER_KEY: { host: new URL(server.url).hostname, value: 'tk_live' },
    });

    await expect(
      sessions.call(
        'team_1:tracker:team:port',
        server.url,
        'search_issues',
        { query: 'queue' },
        {
          connection: null,
          secrets: [SecretName.of('TRACKER_KEY')],
          credentials: new SpotlightCredentials(injection, async () =>
            WorkspaceId.of('ws_1'),
          ),
        },
      ),
    ).rejects.toThrow(/goes only to port 443/);
    expect(server.received).toEqual([]);
  });

  it('sends no token to a server that the owner did not agree to', async () => {
    await expect(
      sessions.tools(server.url, {
        ...injectingNothing,
        connection: tokenFor('the-token', 'https://mcp.tracker.example'),
      }),
    ).rejects.toThrow(/did not send the connection token there/);
    expect(server.received).toEqual([]);
  });

  it('injects a secret in the query, and takes it out of what the server answers', async () => {
    const answered = await sessions.call(
      'team_1:tracker:team:key',
      server.url,
      'delete_issue',
      { id: 'tk/live' },
      {
        connection: null,
        secrets: [SecretName.of('TRACKER_KEY')],
        credentials: {
          injectedFor: async () =>
            injectedSecretsOf([
              {
                location: 'query',
                name: 'key',
                value: 'tk/live',
                bare: 'tk/live',
              },
            ]),
          standInsFor: vi.fn(),
        },
      },
    );

    expect(server.received[server.received.length - 1]?.key).toBe('tk/live');
    expect(JSON.stringify(answered)).not.toContain('tk/live');
    expect(JSON.stringify(answered)).toContain('[secret]');
  });

  it('says when the server does not accept the connection it was handed', async () => {
    const guarded = await fakeMcpServer({ token: 'right' });
    const guardedSessions = new McpSessions(
      allowingOutbound([new URL(guarded.url).hostname]),
      globalThis.fetch,
    );

    try {
      await expect(
        guardedSessions.call(
          'team_1:tracker:team:wrong',
          guarded.url,
          'search_issues',
          { query: 'queue' },
          { ...injectingNothing, connection: tokenFor('wrong', guarded.url) },
        ),
      ).rejects.toBeInstanceOf(McpUnauthorizedError);
      await expect(
        guardedSessions.tools(guarded.url, {
          ...injectingNothing,
          connection: tokenFor('wrong', guarded.url),
        }),
      ).rejects.toBeInstanceOf(McpUnauthorizedError);
    } finally {
      guardedSessions.onModuleDestroy();
      await guarded.close();
    }
  });

  it('says why a server did not list its tools, without the key it echoed', async () => {
    const failing = await serving((request, reply) => {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        const id = fieldOf(JSON.parse(body), 'id') ?? null;
        reply.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: { code: -32600, message: `no such key in ${request.url}` },
          }),
        );
      });
    });
    const listing = new McpSessions(
      allowingOutbound([new URL(failing.origin).hostname]),
      globalThis.fetch,
    );

    try {
      const failure = await listing
        .tools(`${failing.origin}/mcp`, injectingKey)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect(errorOf(failure).message).toContain('[secret]');
      expect(errorOf(failure).message).not.toMatch(/k(%2F|\/)live/);
    } finally {
      listing.onModuleDestroy();
      failing.server.close();
    }
  });

  it('carries no key to another host a server redirects to', async () => {
    const urls: string[] = [];
    const elsewhere = await serving((request, reply) => {
      urls.push(request.url ?? '');
      reply.writeHead(404).end();
    });
    const moving = await serving((request, reply) => {
      reply
        .writeHead(307, { location: `${elsewhere.origin}${request.url}` })
        .end();
    });
    const listing = new McpSessions(
      allowingOutbound([
        new URL(moving.origin).hostname,
        new URL(elsewhere.origin).hostname,
      ]),
      globalThis.fetch,
    );

    try {
      await listing
        .tools(`${moving.origin}/mcp`, injectingKey)
        .catch(() => null);

      expect(urls.length).toBeGreaterThan(0);
      expect(urls.join(' ')).not.toMatch(/k(%2F|\/)live/);
    } finally {
      listing.onModuleDestroy();
      moving.server.close();
      elsewhere.server.close();
    }
  });

  it('follows no redirect that takes the token to another host in the address', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(null, {
          status: 307,
          headers: { location: 'https://other.example/mcp?key=at%2D1' },
        }),
    );
    const listing = new McpSessions(
      allowingOutbound(['mcp.example', 'other.example']),
      fetch,
    );

    try {
      await expect(
        listing.tools('https://mcp.example/mcp', {
          ...injectingNothing,
          connection: tokenFor('at-1', 'https://mcp.example'),
        }),
      ).rejects.toThrow(/other\.example with the token of the connection/);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      listing.onModuleDestroy();
    }
  });

  it('calls no server on a host the deployment does not allow', async () => {
    const nowhere = new McpSessions(
      allowingOutbound(['elsewhere.example']),
      globalThis.fetch,
    );

    await expect(
      nowhere.tools(server.url, injectingNothing),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(server.received).toEqual([]);
  });
});
