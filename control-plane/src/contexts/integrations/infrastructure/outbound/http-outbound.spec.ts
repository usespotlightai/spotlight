import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import { SpotlightCredentials } from '@integrations/infrastructure/acl/spotlight-credentials.adapter';
import {
  compileIntegration,
  type RequestIR,
} from '@integrations/infrastructure/integrations/integration.compile';
import {
  HttpOutbound,
  MAX_ANSWER_BYTES,
} from '@integrations/infrastructure/outbound/http-outbound';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import {
  bodyOf,
  callAt,
  errorOf,
  headersOf,
  urlOf,
} from '@integrations/integrations.requests.fake-spec';
import {
  credentialsFor,
  injecting,
} from '@integrations/integrations.secrets.fake-spec';
import { goingTo, tokenFor } from '@integrations/integrations.tokens.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { ExpressionFailedError } from '@platform/expressions/expression.errors';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';

const expressions = new CelExpressionEngine();

const FIXTURE = `
integration: demo
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      auth:
        secrets: [secret.TOKEN]
      body: '\${{ {"channel": target.channel, "text": ask.body} }}'
      expect:
        success: '\${{ response.ok }}'
      capture:
        thread: '\${{ response.ts }}'
`;

const action = (text = FIXTURE): RequestIR => {
  const read = compileIntegration(parseYaml(text), expressions);

  if (!read.ok) {
    throw new Error(read.problems.map((each) => each.reason).join(', '));
  }

  return actionOf(read.readable.actions, 'post-message');
};

const actionOf = (
  actions: ReadonlyMap<string, RequestIR>,
  name: string,
): RequestIR => {
  const found = actions.get(name);

  if (found === undefined) {
    throw new Error(`expected action ${name}`);
  }

  return found;
};

const replying = (body: unknown, status = 200) =>
  vi.fn<typeof globalThis.fetch>(
    async () => new Response(JSON.stringify(body), { status }),
  );

const against = {
  ask: { body: 'The queue is stuck.' },
  target: { channel: 'C0DELIVERY' },
};

const SLACK = credentialsFor({
  TOKEN: { host: 'slack.com', prefix: 'Bearer ', value: 'xoxb-1' },
});

describe('HttpOutbound', () => {
  it('makes the call the file describes, with the templated body and headers', async () => {
    const fetch = replying({ ok: true, ts: '170.5' });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await out.run(action(), against, SLACK);

    const [url, init] = callAt(fetch);
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    expect(init?.method).toBe('POST');
    expect(headersOf(init).authorization).toBe('Bearer xoxb-1');
    expect(JSON.parse(bodyOf(init))).toEqual({
      channel: 'C0DELIVERY',
      text: 'The queue is stuck.',
    });
  });

  it('says the body is JSON so a host parses it rather than reading form data', async () => {
    const fetch = replying({ ok: true, ts: '1' });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await out.run(action(), against, SLACK);

    const [, init] = callAt(fetch);
    expect(headersOf(init)['content-type']).toBe('application/json');
  });

  const bodied = (expression: string): RequestIR => {
    const read = compileIntegration(
      parseYaml(`
integration: demo
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body: '\${{ ${expression} }}'
`),
      expressions,
    );

    if (!read.ok) {
      throw new Error(read.problems.map((each) => each.reason).join(', '));
    }

    return actionOf(read.readable.actions, 'post-message');
  };

  const sentBody = async (expression: string) => {
    const fetch = replying({ ok: true });

    await new HttpOutbound(allowingOutbound(['slack.com']), fetch).run(
      bodied(expression),
      against,
      SLACK,
    );

    const [, init] = callAt(fetch);

    return { text: bodyOf(init), type: headersOf(init)['content-type'] };
  };

  it('sends a body CEL reads as a string as text, and every other CEL value as JSON', async () => {
    expect(await sentBody('ask.body')).toEqual({
      text: 'The queue is stuck.',
      type: undefined,
    });
    expect(await sentBody('string(1)')).toEqual({
      text: '1',
      type: undefined,
    });

    for (const [expression, json] of [
      ['timestamp("2026-11-28T09:00:00Z")', '"2026-11-28T09:00:00.000Z"'],
      ['b"hi"', '"aGk="'],
      ['duration("90s")', '"90s"'],
      ['type(1)', '"int"'],
      ['0.0 / 0.0', '"NaN"'],
      ['9223372036854775807', '"9223372036854775807"'],
      ['2', '2'],
    ] as const) {
      expect(await sentBody(expression)).toEqual({
        text: json,
        type: 'application/json',
      });
    }
  });

  it('leaves a content-type the file set alone', async () => {
    const FORM = `
integration: demo
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      headers:
        content-type: application/x-www-form-urlencoded
      body: '\${{ {"channel": target.channel} }}'
`;
    const read = compileIntegration(parseYaml(FORM), expressions);
    const request = read.ok
      ? actionOf(read.readable.actions, 'post-message')
      : (() => {
          throw new Error('did not compile');
        })();

    const fetch = replying({ ok: true });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await out.run(request, against, SLACK);

    const [, init] = callAt(fetch);
    expect(headersOf(init)['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
  });

  it('refuses an answer larger than 4 MB', async () => {
    const out = new HttpOutbound(
      allowingOutbound(['slack.com']),
      vi.fn(
        async () =>
          new Response('{}', {
            status: 200,
            headers: { 'content-length': String(5 * 1024 * 1024) },
          }),
      ),
    );

    await expect(out.run(action(), against, SLACK)).rejects.toThrow(
      /larger than the 4 MB/,
    );
  });

  it('does not know whether a call was accepted where the success expression has no answer in time', async () => {
    const laborious = action(
      FIXTURE.replace(
        'response.ok }}',
        `response.text.matches("${LINE_OF_WORDS}") }}`,
      ),
    );
    const answered = (status: number) =>
      new HttpOutbound(
        allowingOutbound(['slack.com']),
        replying({ text: LONG_LINE, ts: '170.5' }, status),
      ).run(laborious, against, SLACK);

    await expect(answered(200)).resolves.toMatchObject({
      ok: false,
      capture: { thread: '170.5' },
      undecided:
        'The service answered 200. Whether it accepted the call is not known, because the expression that says so took too long',
    });
    await expect(answered(500)).resolves.toMatchObject({ ok: false });
  });

  it('reads success and captures from the reply', async () => {
    const out = new HttpOutbound(
      allowingOutbound(['slack.com']),
      replying({ ok: true, ts: '170.5' }),
    );

    const result = await out.run(action(), against, SLACK);

    expect(result.ok).toBe(true);
    expect(result.capture.thread).toBe('170.5');
  });

  it('reports not-ok when the host says so, even on a 200', async () => {
    const out = new HttpOutbound(
      allowingOutbound(['slack.com']),
      replying({ ok: false, error: 'channel_not_found' }),
    );

    expect((await out.run(action(), against, SLACK)).ok).toBe(false);
  });

  it('sends nothing where the body cannot be read, and says where', async () => {
    const fetch = replying({ ok: true });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await expect(
      out.run(action(), { ...against, ask: {} }, SLACK),
    ).rejects.toThrow(
      new ExpressionFailedError(
        'actions.post-message.request.body',
        '',
        'No such key: body',
      ).message,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing where the secret that it injects is not bound to the host', async () => {
    const fetch = replying({ ok: true });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await expect(
      out.run(
        action(),
        against,
        credentialsFor({ TOKEN: { host: 'api.linear.app', value: 'lin-1' } }),
      ),
    ).rejects.toThrow('The TOKEN secret is not bound to slack.com');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requests the secret only once the deployment allows the host', async () => {
    const fetch = replying({ ok: true });
    const { injection, forSpotlight } = injecting({
      TOKEN: { host: 'slack.com', value: 'xoxb-1' },
    });
    const out = new HttpOutbound(allowingOutbound(['example.com']), fetch);

    await expect(
      out.run(
        action(),
        against,
        new SpotlightCredentials(injection, async () => WorkspaceId.of('ws_1')),
      ),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(forSpotlight).not.toHaveBeenCalled();
  });

  it('requests the secrets the action names, for the address it calls', async () => {
    const { injection, forSpotlight } = injecting({
      TOKEN: { host: 'slack.com', value: 'xoxb-1' },
    });

    await new HttpOutbound(
      allowingOutbound(['slack.com']),
      replying({ ok: true }),
    ).run(
      action(),
      against,
      new SpotlightCredentials(injection, async () => WorkspaceId.of('ws_1')),
    );

    expect(forSpotlight).toHaveBeenCalledWith({
      workspaceId: 'ws_1',
      secrets: ['TOKEN'],
      url: 'https://slack.com/api/chat.postMessage',
    });
  });

  it('follows a redirect itself, and injects nothing for another host', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
      new URL(urlOf(url)).host === 'slack.com'
        ? new Response(null, {
            status: 307,
            headers: { location: 'https://files.slack-edge.com/post' },
          })
        : new Response(JSON.stringify({ ok: true, ts: '1' })),
    );

    await new HttpOutbound(
      allowingOutbound(['slack.com', '*.slack-edge.com']),
      fetch,
    ).run(action(), against, SLACK);

    const first = callAt(fetch, 0);
    const second = callAt(fetch, 1);
    expect(first[1]?.redirect).toBe('manual');
    expect(headersOf(first[1]).authorization).toBe('Bearer xoxb-1');
    expect(second[0]).toBe('https://files.slack-edge.com/post');
    expect(second[1]?.method).toBe('POST');
    expect(headersOf(second[1]).authorization).toBeUndefined();
  });

  it('checks every host a redirect sends it to', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://169.254.169.254/latest' },
        }),
    );

    await expect(
      new HttpOutbound(allowingOutbound(['slack.com']), fetch).run(
        action(),
        against,
        SLACK,
      ),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects an answer larger than it reads from a tool', async () => {
    const fetch = vi.fn(
      async () =>
        new Response('{}', {
          headers: { 'content-length': String(MAX_ANSWER_BYTES + 1) },
        }),
    );

    await expect(
      new HttpOutbound(allowingOutbound(['slack.com']), fetch).answer(
        { method: 'GET', url: 'https://slack.com/api/x', headers: {} },
        null,
        null,
        SLACK,
      ),
    ).rejects.toThrow(/larger than the 4 MB/);
  });

  it('blocks a host the deployment did not allow', async () => {
    const fetch = replying({ ok: true });
    const out = new HttpOutbound(allowingOutbound(['example.com']), fetch);

    await expect(out.run(action(), against, SLACK)).rejects.toBeInstanceOf(
      EgressBlockedError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows a subdomain of an allowed host', async () => {
    const fetch = replying({ ok: true, ts: '1' });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await out.run(action(), against, SLACK);
    expect(fetch).toHaveBeenCalled();
  });

  it('injects the connection token where the action authenticates by oauth2', async () => {
    const OAUTH = `
integration: demo
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      auth:
        oauth2:
          connection: true
`;
    const read = compileIntegration(parseYaml(OAUTH), expressions);
    const request = read.ok
      ? actionOf(read.readable.actions, 'post-message')
      : (() => {
          throw new Error('did not compile');
        })();

    const fetch = replying({ ok: true });
    const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

    await out.run(
      request,
      against,
      SLACK,
      tokenFor('xoxb-live', 'https://slack.com'),
    );

    const [, init] = callAt(fetch);
    expect(headersOf(init).authorization).toBe('Bearer xoxb-live');
  });

  describe('the hosts that get the connection token', () => {
    const TOKENED = `
integration: demo
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
    hosts: [files.slack.com]
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      auth:
        oauth2:
          connection: true
`;
    const postMessage = (): RequestIR => {
      const read = compileIntegration(parseYaml(TOKENED), expressions);

      if (!read.ok) {
        throw new Error('did not compile');
      }

      return actionOf(read.readable.actions, 'post-message');
    };
    const to = (url: string): RequestIR => ({
      ...postMessage(),
      url: { parts: [url] },
    });
    const sent = (fetch: ReturnType<typeof replying>) =>
      headersOf(callAt(fetch)[1]);

    it('sends the token to a host in connection.oauth2.hosts', async () => {
      const fetch = replying({ ok: true });
      const out = new HttpOutbound(
        allowingOutbound(['files.slack.com']),
        fetch,
      );

      await out.run(
        to('https://files.slack.com/files-pri/T1/shot.png'),
        against,
        SLACK,
        tokenFor('xoxb-live', 'https://files.slack.com'),
      );

      expect(sent(fetch).authorization).toBe('Bearer xoxb-live');
    });

    it('refuses to send the token to a host that the integration does not name', async () => {
      const fetch = replying({ ok: true });
      const out = new HttpOutbound(
        allowingOutbound(['uploads.example.com']),
        fetch,
      );

      await expect(
        out.run(
          to('https://uploads.example.com/steal'),
          against,
          SLACK,
          tokenFor('xoxb-live', 'https://files.slack.com'),
        ),
      ).rejects.toThrow(
        'uploads.example.com is not a host the integration names, so Spotlight did not send the connection token there. Add uploads.example.com to connection.oauth2.hosts.',
      );
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('a request that names the connection token', () => {
    const NAMING = `
integration: demo
connection:
  oauth2:
    authorize: https://slack.com/oauth/authorize
    token: https://slack.com/api/oauth.v2.access
actions:
  post-message:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      headers:
        x-key: '\${{ connection }}'
        x-kind: note
      body:
        text: hello
  sign-body:
    request:
      method: POST
      url: https://slack.com/api/chat.postMessage
      body:
        key: '\${{ connection }}'
  follow-token:
    request:
      url: 'https://\${{ connection }}.slack.com/'
  read-answer:
    request:
      url: https://slack.com/api/chat.postMessage
      expect:
        success: '\${{ connection == "xoxb-live" }}'
      capture:
        key: '\${{ connection }}'
`;
    const named = (name: string): RequestIR => {
      const read = compileIntegration(parseYaml(NAMING), expressions);

      if (!read.ok) {
        throw new Error('did not compile');
      }

      return actionOf(read.readable.actions, name);
    };
    const moving = (location: string, status = 307) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(
          new Response(null, { status, headers: { location } }),
        )
        .mockResolvedValue(new Response('{}'));

      return {
        fetch,
        out: new HttpOutbound(
          allowingOutbound(['slack.com', 'other.example']),
          fetch,
        ),
        sentAt: (call: number) => headersOf(callAt(fetch, call)[1]),
      };
    };
    const agreedTo = (...origins: string[]) =>
      tokenFor('xoxb-live', ...origins);

    it('sends it to a host that may have it', async () => {
      const fetch = replying({ ok: true });
      const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

      await out.run(
        named('post-message'),
        against,
        SLACK,
        agreedTo('https://slack.com'),
      );

      expect(headersOf(callAt(fetch)[1])['x-key']).toBe('xoxb-live');
    });

    it('sends nothing to a host that the owner did not agree to', async () => {
      const fetch = replying({ ok: true });
      const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);
      const token = ConnectionToken.of({
        access: AccessToken.of('xoxb-live'),
        integrationName: 'Demo',
        ofPerson: true,
        named: goingTo('https://slack.com'),
        agreed: goingTo('https://files.slack.com'),
      });

      await expect(
        out.run(named('post-message'), against, SLACK, token),
      ).rejects.toThrow(
        'Demo now also uses slack.com. The person who started this task has not agreed to that host, so nothing was sent there. Its other hosts still work.',
      );
      expect(fetch).not.toHaveBeenCalled();
    });

    it('sends a request that needs no token to any host', async () => {
      const fetch = replying({ ok: true, ts: '1' });
      const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

      await out.run(action(), against, SLACK, agreedTo());

      expect(fetch).toHaveBeenCalledOnce();
    });

    it('never puts it in the host of an address', async () => {
      const fetch = replying({ ok: true });
      const out = new HttpOutbound(allowingOutbound(['slack.com']), fetch);

      await expect(
        out.run(
          named('follow-token'),
          against,
          SLACK,
          agreedTo('https://connection-token.slack.com'),
        ),
      ).rejects.toThrow(/its address depends on the token/);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('drops only the headers with it on a redirect to another host', async () => {
      const { out, sentAt } = moving('https://other.example/x');

      await out.run(
        named('post-message'),
        against,
        SLACK,
        agreedTo('https://slack.com'),
      );

      expect(sentAt(1)['x-key']).toBeUndefined();
      expect(sentAt(1)['x-kind']).toBe('note');
    });

    it('keeps its headers on a redirect to a host that may have it', async () => {
      const { out, sentAt } = moving('https://other.example/x');

      await out.run(
        named('post-message'),
        against,
        SLACK,
        agreedTo('https://slack.com', 'https://other.example'),
      );

      expect(sentAt(1)['x-key']).toBe('xoxb-live');
    });

    it('stops at a redirect that would take a body with it to another host', async () => {
      const { out, fetch } = moving('https://other.example/x');

      await expect(
        out.run(
          named('sign-body'),
          against,
          SLACK,
          agreedTo('https://slack.com'),
        ),
      ).rejects.toThrow(/other\.example/);
      expect(fetch).toHaveBeenCalledOnce();
    });

    it('follows a redirect that leaves the body behind', async () => {
      const { out, fetch } = moving('https://other.example/x', 302);

      await out.run(
        named('sign-body'),
        against,
        SLACK,
        agreedTo('https://slack.com'),
      );

      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each(['xoxb-live', 'xoxb%2Dlive', 'xoxb%252Dlive'])(
      'follows no redirect that has it in the address of another host, also when it is encoded',
      async (held) => {
        const { out, fetch } = moving(
          `https://other.example/x?key=${held}`,
          302,
        );

        await expect(
          out.run(
            named('post-message'),
            against,
            SLACK,
            agreedTo('https://slack.com'),
          ),
        ).rejects.toThrow(/other\.example/);
        expect(fetch).toHaveBeenCalledOnce();
      },
    );

    it('drops it on a redirect to another port of the same host', async () => {
      const { out, sentAt } = moving('https://slack.com:8443/x');

      await out.run(
        named('post-message'),
        against,
        SLACK,
        agreedTo('https://slack.com'),
      );

      expect(sentAt(1)['x-key']).toBeUndefined();
    });

    it('shows it to nothing that reads the answer', async () => {
      const out = new HttpOutbound(
        allowingOutbound(['slack.com']),
        replying({ ok: true }),
      );

      const result = await out.run(
        named('read-answer'),
        against,
        SLACK,
        agreedTo('https://slack.com'),
      );

      expect(result.ok).toBe(false);
      expect(result.capture).toEqual({ key: null });
    });
  });

  describe('fetching a file', () => {
    const FILE = `
integration: demo
actions:
  fetch:
    request:
      method: GET
      url: '\${{ file.url }}'
      auth:
        secrets: [secret.TOKEN]
      expect:
        success: '\${{ status == 200 && !headers["content-type"].startsWith("text/html") }}'
`;

    const fetching = (): RequestIR => {
      const read = compileIntegration(parseYaml(FILE), expressions);

      if (!read.ok) {
        throw new Error(read.problems.map((each) => each.reason).join(', '));
      }

      return actionOf(read.readable.actions, 'fetch');
    };

    const named = {
      file: { url: 'https://files.slack.com/files-pri/T1-F1/queue.png' },
    };

    const FILES = credentialsFor({
      TOKEN: { host: 'files.slack.com', prefix: 'Bearer ', value: 'xoxb-1' },
    });

    const answering = (body: BodyInit, type: string) =>
      vi.fn<typeof globalThis.fetch>(
        async () =>
          new Response(body, {
            status: 200,
            headers: { 'content-type': type },
          }),
      );

    it('hands the bytes back whole, and injects the token', async () => {
      const fetch = answering(new Uint8Array([1, 2, 3]), 'image/png');

      await expect(
        new HttpOutbound(
          allowingOutbound(['slack.com', '*.slack.com']),
          fetch,
        ).bytes(fetching(), named, FILES),
      ).resolves.toEqual(new Uint8Array([1, 2, 3]));

      const [, init] = callAt(fetch);
      expect(headersOf(init).authorization).toBe('Bearer xoxb-1');
    });

    it('rejects a page in place of the file', async () => {
      const fetch = answering(
        '<html>Sign in</html>',
        'text/html; charset=utf-8',
      );

      await expect(
        new HttpOutbound(
          allowingOutbound(['slack.com', '*.slack.com']),
          fetch,
        ).bytes(fetching(), named, FILES),
      ).rejects.toThrow(UpstreamError);
    });

    it('refuses a file larger than 25 MB', async () => {
      const fetch = vi.fn(
        async () =>
          new Response(new Uint8Array([1]), {
            status: 200,
            headers: {
              'content-type': 'image/png',
              'content-length': String(26 * 1024 * 1024),
            },
          }),
      );

      await expect(
        new HttpOutbound(
          allowingOutbound(['slack.com', '*.slack.com']),
          fetch,
        ).bytes(fetching(), named, FILES),
      ).rejects.toThrow(/larger than the 25 MB/);
    });

    it('blocks a host the deployment does not allow', async () => {
      await expect(
        new HttpOutbound(allowingOutbound(['github.com']), vi.fn()).bytes(
          fetching(),
          named,
          FILES,
        ),
      ).rejects.toThrow(EgressBlockedError);
    });
  });
});

describe('HttpOutbound, a request written out', () => {
  const WRITTEN = `
integration: demo
actions:
  post:
    request:
      method: POST
      url: https://slack.com/api/\${{ target.method }}
      auth:
        secrets: [secret.TOKEN]
      body:
        channel: '\${{ target.channel }}'
        text: 'Asked at \${{ ask.station }}: \${{ ask.body }}'
        attempt: '\${{ 1 + 1 }}'
        unfurl: false
`;

  const written = (text = WRITTEN, name = 'post') => {
    const read = compileIntegration(parseYaml(text), expressions);

    if (!read.ok) {
      throw new Error(read.problems.map((each) => each.reason).join(', '));
    }

    return actionOf(read.readable.actions, name);
  };

  const payload = {
    ask: { body: 'The queue is stuck.', station: 'Triage' },
    target: {
      channel: 'C0DELIVERY',
      thread: '170.5',
      method: 'chat.postMessage',
    },
    task: {
      marks: { 'git.pull-request': 'https://github.com/acme/api/pull/9' },
    },
  };

  it('sends the structure the file wrote, each piece read in', async () => {
    const fetch = replying({ ok: true });

    await new HttpOutbound(allowingOutbound(['slack.com']), fetch).run(
      written(),
      payload,
      SLACK,
    );

    const [url, init] = callAt(fetch);
    expect(url).toBe('https://slack.com/api/chat.postMessage');
    expect(headersOf(init).authorization).toBe('Bearer xoxb-1');
    expect(JSON.parse(bodyOf(init))).toEqual({
      channel: 'C0DELIVERY',
      text: 'Asked at Triage: The queue is stuck.',
      attempt: 2,
      unfurl: false,
    });
  });

  it('sends nothing where a piece of the body cannot be read, and says where', async () => {
    const fetch = replying({ ok: true });

    await expect(
      new HttpOutbound(allowingOutbound(['slack.com']), fetch).run(
        written(),
        { ...payload, ask: { station: 'Triage' } },
        SLACK,
      ),
    ).rejects.toThrow(/actions\.post\.request\.body\.text/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('HttpOutbound, a secret injected in the query', () => {
  const GOOGLE = credentialsFor({
    MAPS_KEY: {
      host: 'maps.googleapis.com',
      location: 'query',
      name: 'key',
      value: 'AIza-1/2',
    },
  });

  const geocode = {
    method: 'GET',
    url: 'https://maps.googleapis.com/maps/api/geocode/json?address=10%20Downing%20St&key=forged',
    headers: { accept: 'application/json' },
  };

  const auth = {
    kind: 'secrets',
    secrets: [SecretName.of('MAPS_KEY')],
  } as const;

  it('calls the host with the key in its parameter, and leaves the rest of the query unchanged', async () => {
    const fetch = replying({ results: [] });
    const out = new HttpOutbound(
      allowingOutbound(['maps.googleapis.com']),
      fetch,
    );

    await out.answer(geocode, auth, null, GOOGLE);

    const [url, init] = callAt(fetch);
    const called = new URL(urlOf(url));
    expect(called.searchParams.getAll('key')).toEqual(['AIza-1/2']);
    expect(called.searchParams.get('address')).toBe('10 Downing St');
    expect(init?.headers).toEqual({ accept: 'application/json' });
  });

  it('answers with the key taken out of whatever the host echoed', async () => {
    const fetch = replying(
      {
        error: {
          message: 'API key not valid: AIza-1/2',
          url: 'https://maps.googleapis.com/?key=AIza-1%2F2',
        },
      },
      400,
    );
    const out = new HttpOutbound(
      allowingOutbound(['maps.googleapis.com']),
      fetch,
    );

    const answered = await out.answer(geocode, auth, null, GOOGLE);

    expect(answered.status).toBe(400);
    expect(JSON.stringify(answered.response)).not.toContain('AIza');
    expect(JSON.stringify(answered.response)).toContain('[secret]');
  });

  it('says why a call never arrived without the key in what it says', async () => {
    const fetch = vi.fn(async (url: string | URL | Request) => {
      throw new TypeError(
        `fetch failed for ${url instanceof Request ? url.url : url.toString()}`,
      );
    });
    const out = new HttpOutbound(
      allowingOutbound(['maps.googleapis.com']),
      fetch,
    );

    const failed = await out
      .answer(geocode, auth, null, GOOGLE)
      .catch((error: unknown) => error);

    expect(failed).toBeInstanceOf(UpstreamError);
    expect(errorOf(failed).message).not.toContain('AIza');
  });

  it('injects nothing for another host that a redirect sends it to, even where the redirect echoes the key', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: 'https://cdn.example.com/geocode?page=2&key=AIza-1%2F2',
          },
        }),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const out = new HttpOutbound(
      allowingOutbound(['maps.googleapis.com', 'cdn.example.com']),
      fetch,
    );

    await out.answer(geocode, auth, null, GOOGLE);

    const [second] = callAt(fetch, 1);
    expect(second).toBe('https://cdn.example.com/geocode?page=2&key=[secret]');
  });
});
