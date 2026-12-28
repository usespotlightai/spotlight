import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib';

import { OutboundHostsUnreadError } from '@identity/application/errors/outbound-hosts-unread.error';
import {
  scopedTo,
  unscoped,
} from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import type { HookRequest } from '@integrations/application/ports/hook-requests.port';
import type {
  HookEventInstance,
  ListeningHook,
} from '@integrations/application/ports/hook-runtime.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import { taskViewOf } from '@integrations/application/ports/tasks-for-hooks.fake-spec';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { pullRequestOpening } from '@integrations/domain/value-objects/hook-event-facts.fake-spec';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type {
  HookStepOutcome,
  WaitingHookStep,
} from '@integrations/domain/value-objects/hook-step-outcome.vo';
import { HookRequests } from '@integrations/infrastructure/hooks/hook-requests';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import {
  headersOf,
  callAt,
} from '@integrations/integrations.requests.fake-spec';
import { fieldOf } from '@platform/json/field-of';
import { signatureOf } from '@platform/outbound/standard-webhooks';
import type {
  NetworkCallsPort,
  NetworkCallState,
} from '@runs/application/ports/network-calls.port';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Mock } from 'vitest';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-26T10:00:00.000Z');

const SECRET = SigningSecret.of(
  `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`,
);

const HOOK: ListeningHook = {
  id: HookDefinitionId.of('hook_1'),
  key: HookKey.of('dba-review'),
  teamId: TeamId.of('team_1'),
  blocks: true,
  compiled: null,
  broken: null,
  written: null,
};

const INSTANCE: HookEventInstance = {
  on: 'pull-request.opening',
  occurrence: HookOccurrenceKey.of('occurrence_1'),
  firing: null,
  run: null,
  at: NOW,
  event: pullRequestOpening(['db/migrations/1.sql']),
  task: taskViewOf(),
};

const hookRequest = (overrides: Partial<HookRequest> = {}): HookRequest => ({
  hook: HOOK,
  instance: INSTANCE,
  step: HookStepName.of('check'),
  url: 'https://dba.example.com/review',
  headers: { 'x-team': 'core' },
  body: '{"files":["db/migrations/1.sql"]}',
  fromNetwork: false,
  placement: RunnerPlacement.anywhere(),
  signing: { kind: 'hmac' },
  deadline: new Date(NOW.getTime() + 10_000),
  waitMode: 'wait',
  ...overrides,
});

const TOKEN = 'callback_token';

const network = (): NetworkCallsPort => ({
  queue: vi.fn(async () => 'call_1'),
  stateOf: vi.fn(async () => ({ kind: 'waiting' as const })),
  answered: vi.fn(async () => ({
    kind: 'answered' as const,
    response: {
      status: 200,
      headers: {},
      body: new TextEncoder().encode('{"ok":true}'),
      mayBeCut: false,
      ms: 40,
      error: null,
    },
  })),
});

const answeredWith = (
  body: string,
  over: Partial<
    Extract<NetworkCallState, { kind: 'answered' }>['response']
  > = {},
): NetworkCallState => ({
  kind: 'answered',
  response: {
    status: 200,
    headers: {},
    body: new TextEncoder().encode(body),
    mayBeCut: false,
    ms: 30,
    error: null,
    ...over,
  },
});

// As a service answers whose connection ends too early. Fetch unpacks what came.
const cutInside = async (coding: string, bytes: Uint8Array) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-encoding': coding });
    response.end(bytes);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();

  if (address === null || typeof address === 'string') {
    throw new Error('it listens nowhere');
  }

  return {
    fetched: () => fetch(`http://127.0.0.1:${address.port}/`),
    close: () => server.close(),
  };
};

const DENIAL = '{"deny":"no"}';

const requests = (
  reply: typeof globalThis.fetch,
  calls: NetworkCallsPort = network(),
  allowed = ['example.com', '*.example.com'],
  secret: SigningSecret | null = SECRET,
  limits: OutboundLimitsPort = unlimited,
  hosts: WorkspaceOutboundScopePort = unscoped,
  signs = true,
) => {
  const fetch = vi.fn<typeof globalThis.fetch>(reply);
  const signed = vi.fn(async () => 'jwt');

  return {
    fetch,
    calls,
    signed,
    requests: new HookRequests(
      {
        callbackUrl: 'https://spotlight.example.com/api/hook-callbacks',
        policy: allowingOutbound(allowed),
      },
      { signingSecretOf: async () => secret },
      {
        signs,
        issuer: 'https://spotlight.example.com/api',
        signed,
        keys: async () => ({ keys: [] }),
      },
      calls,
      limits,
      hosts,
      { now: () => new Date(), sleep: async () => {} },
      fetch,
    ),
  };
};

const sentHeaders = (fetch: Mock<typeof globalThis.fetch>) =>
  headersOf(callAt(fetch)[1]);

const waitingOf = (outcome: HookStepOutcome): WaitingHookStep => {
  if (outcome.status !== 'waiting') {
    throw new Error('expected a waiting step');
  }

  return outcome;
};

describe('HookRequests', () => {
  it('signs as Standard Webhooks do, with a callback token and a stable id', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{"ok":true}', { status: 200 }),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);
    const headers = sentHeaders(fetch);

    expect(stepResult.outcome).toEqual({
      name: HookStepName.of('check'),
      status: 'done',
      output: { ok: true },
    });
    expect(headers['webhook-signature']).toBe(
      signatureOf(
        SECRET.key,
        headers['webhook-id'],
        Math.floor(NOW.getTime() / 1000),
        hookRequest().body,
      ),
    );
    expect(headers['spotlight-callback-token']).toBe('callback_token');
    expect(headers['spotlight-callback-url']).toBe(
      'https://spotlight.example.com/api/hook-callbacks',
    );
    expect(headers['x-team']).toBe('core');

    await sending.sent(hookRequest(), TOKEN, NOW);
    expect(sentHeaders(fetch)['webhook-id']).toBe(headers['webhook-id']);
  });

  it('keeps the signature and tokens out of the trace', async () => {
    const { requests: sending } = requests(
      async () => new Response('{}', { status: 200 }),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(JSON.stringify(stepResult.trace)).not.toMatch(
      /callback_token|webhook-signature/,
    );
  });

  it('takes out its token and signature where the service sends them back', async () => {
    const { requests: sending } = requests(async (_url, init) => {
      const headers = headersOf(init);

      return new Response(
        JSON.stringify({
          deny: `token ${headers['spotlight-callback-token']}`,
          signature: headers['webhook-signature'],
          escaped: 'ESCAPED',
          id: headers['webhook-id'],
        }).replace('ESCAPED', String.raw`\u0063allback_token`),
      );
    });

    const { outcome, trace, denyReason } = await sending.sent(
      hookRequest(),
      TOKEN,
      NOW,
    );

    expect(outcome).toMatchObject({
      output: {
        deny: 'token [secret]',
        signature: '[secret]',
        escaped: '[secret]',
        id: expect.stringMatching(/^msg_/) as unknown,
      },
    });
    expect(denyReason).toBe('token [secret]');
    expect(JSON.stringify(trace)).not.toContain(TOKEN);
  });

  it('leaves no part of its token where a long answer is cut', async () => {
    const { requests: sending } = requests(
      async () =>
        new Response(`${'x'.repeat(16 * 1024 - 8)}${TOKEN}${'x'.repeat(100)}`),
    );

    const { outcome } = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(fieldOf(outcome, 'output')).toBe(
      `${'x'.repeat(16 * 1024 - 8)}[secret]`,
    );
  });

  it('takes out its token and signature from an error and from a host', async () => {
    const calls = network();
    vi.mocked(calls.answered).mockResolvedValueOnce({
      kind: 'answered',
      response: {
        status: 0,
        headers: {},
        body: new Uint8Array(),
        mayBeCut: false,
        ms: 30,
        error: `no ${TOKEN}`,
      },
    });
    const { requests: sending } = requests(async () => {
      throw new Error(`bad header ${TOKEN}`);
    }, calls);

    for (const fromNetwork of [false, true]) {
      const stepResult = await sending.sent(
        hookRequest({ fromNetwork }),
        TOKEN,
        NOW,
      );

      expect(JSON.stringify(stepResult)).toContain('[secret]');
      expect(JSON.stringify(stepResult)).not.toContain(TOKEN);
    }
  });

  it('shows no password of an address, whatever comes of the request', async () => {
    const url = 'https://user:pa55word@dba.example.com/review';
    const replies: readonly (typeof globalThis.fetch)[] = [
      async () => new Response('{}'),
      async () => new Response('', { status: 500 }),
      async (address, init) => {
        return new Response(new Request(address, init).method);
      },
    ];

    for (const reply of replies) {
      const { requests: sending } = requests(reply);
      const stepResults = [
        await sending.sent(hookRequest({ url }), TOKEN, NOW),
        await sending.sent(
          hookRequest({ url: url.replace('example.com', 'example.org') }),
          TOKEN,
          NOW,
        ),
        sending.unanswered(hookRequest({ url }), NOW),
        sending.notSent(
          hookRequest({ url }),
          HookFailure.refusedByPolicy('no'),
          NOW,
        ),
      ];

      for (const stepResult of stepResults) {
        expect(stepResult.trace?.target).toMatch(
          /^https:\/\/dba\.example\.(com|org)\/review$/,
        );
        expect(JSON.stringify(stepResult)).not.toMatch(/pa55word|user:/);
      }
    }
  });

  it('sends nothing when a hook that signs with a secret has none', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      ['example.com'],
      null,
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        reason: expect.stringMatching(/no secret/) as unknown,
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores no more of an answer than it can show', async () => {
    const { requests: sending } = requests(
      async () => new Response('x'.repeat(100_000), { status: 200 }),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(fieldOf(stepResult.outcome, 'output')).toHaveLength(16 * 1024);
  });

  it.each([17_000, 1024 * 1024])(
    'hears a denial in an answer of %d bytes, and stores its start',
    async (size) => {
      const start = '{"findings":"';
      const end = '","deny":"drops a column"}';
      const answer = start + 'x'.repeat(size - start.length - end.length) + end;
      const { requests: sending } = requests(async () => new Response(answer));

      const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

      expect(stepResult.denyReason).toBe('drops a column');
      expect(stepResult.outcome).toEqual({
        name: HookStepName.of('check'),
        status: 'done',
        output: answer.slice(0, 16 * 1024),
      });
      expect(stepResult.trace?.response).toBe(answer.slice(0, 16 * 1024));
      expect(stepResult.trace?.note).toBeNull();
    },
  );

  it('fails a step whose answer is longer than it reads', async () => {
    const { requests: sending } = requests(
      async () => new Response('x'.repeat(1024 * 1024 + 1)),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).toEqual({
      name: HookStepName.of('check'),
      status: 'failed',
      code: 'too-large',
      reason:
        'was answered 200 by https://dba.example.com/review, but the answer was longer than Spotlight reads',
      output: 'x'.repeat(16 * 1024),
    });
    expect(stepResult.trace).toMatchObject({
      failed: true,
      note: 'The answer was longer than Spotlight reads. Keep it under 1 MB, or under 256 KB if a host in your network sends the request.',
    });
  });

  it('stops reading an answer that has no end', async () => {
    let chunks = 0;
    let isCancelled = false;
    const { requests: sending } = requests(
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              chunks += 1;
              controller.enqueue(new Uint8Array(64 * 1024));
            },
            cancel() {
              isCancelled = true;
            },
          }),
        ),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).toMatchObject({ code: 'too-large' });
    expect(chunks).toBeLessThan(20);
    expect(isCancelled).toBe(true);
  });

  it('breaks no character where it cuts what it stores', async () => {
    const { requests: sending } = requests(
      async () => new Response(`x${'é'.repeat(10_000)}`),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(fieldOf(stepResult.outcome, 'output')).toBe(`x${'é'.repeat(8_191)}`);
  });

  it('hears a denial after a byte order mark', async () => {
    const { requests: sending } = requests(
      async () => new Response('\uFEFF{"deny":"no"}'),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.denyReason).toBe('no');
  });

  it.each([
    ['cut-off JSON', '{"deny":"no"', 'text/plain'],
    ['a cut-off list', ' [1, 2', 'text/plain'],
    ['words that say they are JSON', 'no', 'application/json; charset=utf-8'],
    ['words that say they are a problem', 'no', 'application/problem+json'],
    ['bytes that are no text', Uint8Array.of(0x1f, 0x8b, 8, 0), 'text/plain'],
    ['words that say they are JSON in text', 'no', 'text/json'],
    [
      'words that say it twice',
      'no',
      'text/plain, application/json; charset=utf-8',
    ],
    ['a denial after a guard', `)]}',\n${DENIAL}`, 'text/plain'],
    ['a denial after a comment', `/* rule 7 */ ${DENIAL}`, 'text/plain'],
    ['a denial after a space of no width', `\u200B${DENIAL}`, 'text/plain'],
    ['a denial after a NUL', `\0${DENIAL}`, 'text/plain'],
    ['a denial in an event stream', `data: ${DENIAL}`, 'text/event-stream'],
    ['a denial in UTF-16', Buffer.from(`x ${DENIAL}`, 'utf16le'), 'text/plain'],
    [
      'lists in lists without end',
      `${'['.repeat(400_000)}${']'.repeat(400_000)}`,
      'application/json',
    ],
    [
      'the same around its own token',
      `${'['.repeat(400_000)}"\\u0063allback_token"${']'.repeat(400_000)}`,
      'application/json',
    ],
  ])('fails on %s, and does not ask again', async (_name, body, type) => {
    const { requests: sending } = requests(
      async () => new Response(body, { headers: { 'content-type': type } }),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).toMatchObject({
      status: 'failed',
      code: 'errored',
      reason:
        'was answered 200 by https://dba.example.com/review, but Spotlight could not read the answer',
    });
    expect(stepResult.trace?.note).toBe(
      'Spotlight could not read the answer. Return valid JSON in UTF-8, or an empty body.',
    );
  });

  it.each([
    ['plain words', 'ok', 'text/plain'],
    ['its own token', TOKEN, 'text/plain'],
    ['nothing', '', 'application/json'],
    ['a text in JSON', '"[ok"', 'text/plain'],
    ['another key', '{"Deny":"no"}', 'application/json'],
  ])('takes %s for an answer', async (_name, body, type) => {
    const { requests: sending } = requests(
      async () => new Response(body, { headers: { 'content-type': type } }),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).toMatchObject({ status: 'done' });
    expect(stepResult.denyReason).toBeNull();
  });

  it.each([
    ['gzip', gzipSync(DENIAL), [0, 1, 4, 10]],
    ['br', brotliCompressSync(DENIAL), [0, 1, 4]],
    ['zstd', zstdCompressSync(DENIAL), [0, 1, 4]],
  ])(
    'fails on an answer that is cut inside its %s',
    async (coding, packed, cuts) => {
      for (const bytes of cuts) {
        const service = await cutInside(coding, packed.subarray(0, bytes));

        try {
          const { requests: sending } = requests(service.fetched);
          const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

          expect(stepResult.outcome).toMatchObject({ code: 'errored' });
        } finally {
          service.close();
        }
      }
    },
  );

  it.each(['gzip', 'deflate', 'br', 'zstd'])(
    'fails on an answer that says %s and is none, and does not ask again',
    async (coding) => {
      const service = await cutInside(coding, Buffer.from('no compression'));

      try {
        const { requests: sending } = requests(service.fetched);
        const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

        expect(stepResult.outcome).toMatchObject({ code: 'errored' });
      } finally {
        service.close();
      }
    },
  );

  // Which Node throws for which cut answer depends on its version, so both ends of a read are tried by hand too.
  it.each([
    ['Z_BUF_ERROR', 'errored'],
    ['ZSTD_error_corruption_detected', 'errored'],
    ['ERR__ERROR_FORMAT_PADDING_2', 'errored'],
    ['UND_ERR_SOCKET', 'unreachable'],
    ['ECONNRESET', 'unreachable'],
  ])('takes a read that ends with %s as %s', async (code, expected) => {
    const { requests: sending } = requests(
      async () =>
        new Response(
          new ReadableStream({
            pull: (controller) => {
              controller.error(
                Object.assign(new TypeError('terminated'), {
                  cause: Object.assign(new Error('it broke'), { code }),
                }),
              );
            },
          }),
          { headers: { 'content-encoding': 'zstd' } },
        ),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).toMatchObject({ code: expected });
  });

  const brokenAfter = (start: string) =>
    requests(async () => {
      const parts = [new TextEncoder().encode(start)];

      return new Response(
        new ReadableStream({
          pull: (controller) => {
            const part = parts.shift();

            if (part) {
              controller.enqueue(part);

              return;
            }

            controller.error(
              Object.assign(new TypeError('terminated'), {
                cause: Object.assign(new Error('it broke'), {
                  code: 'Z_DATA_ERROR',
                }),
              }),
            );
          },
        }),
        { headers: { 'content-encoding': 'gzip' } },
      );
    }).requests.sent(hookRequest(), TOKEN, NOW);

  it.each(['{"ok":true}', 'ok', 'null'])(
    'takes %s for no consent if the answer breaks after it',
    async (start) => {
      const stepResult = await brokenAfter(start);

      expect(stepResult.outcome).toMatchObject({ code: 'errored' });
    },
  );

  it.each([
    ['breaks', brokenAfter],
    [
      'just ends',
      (start: string) =>
        requests(
          async () =>
            new Response(start, {
              headers: { 'content-type': 'application/json' },
            }),
        ).requests.sent(hookRequest(), TOKEN, NOW),
    ],
  ])(
    'stores no start of a secret from an answer that %s inside it',
    async (_name, answered) => {
      const stored = JSON.stringify(
        await answered(`{"echo":"${TOKEN.slice(0, 9)}`),
      );

      expect(stored).toContain('echo');
      expect(stored).not.toContain('callback_');
    },
  );

  it('fails on an answer in a coding that it does not know, and reads one that it does', async () => {
    const stepOf = async (coding: string, body: string | null, status = 200) =>
      requests(
        async () =>
          new Response(body, {
            status,
            headers: { 'content-encoding': coding },
          }),
      ).requests.sent(hookRequest(), TOKEN, NOW);

    for (const coding of ['compress', 'gzip, foo', 'aws-chunked']) {
      expect((await stepOf(coding, 'ok')).outcome).toMatchObject({
        code: 'errored',
      });
    }

    expect((await stepOf('gzip', DENIAL)).denyReason).toBe('no');
    for (const [coding, body, status] of [
      ['GZIP', 'ok', 200],
      ['identity', '', 200],
      ['gzip', null, 204],
    ] as const) {
      expect((await stepOf(coding, body, status)).outcome).toMatchObject({
        status: 'done',
      });
    }
  });

  it.each([
    [{}, "The response was compressed, so egress couldn't redact it.", ''],
    [{ 'content-encoding': 'br' }, null, 'ok'],
  ])(
    'fails on an answer that a host could not read either',
    async (headers, error, body) => {
      const calls = network();
      vi.mocked(calls.answered).mockResolvedValueOnce({
        kind: 'answered',
        response: {
          status: 200,
          headers,
          body: new TextEncoder().encode(body),
          mayBeCut: false,
          ms: 30,
          error,
        },
      });
      const { requests: sending } = requests(
        async () => new Response('{}'),
        calls,
      );

      const stepResult = await sending.sent(
        hookRequest({ fromNetwork: true }),
        TOKEN,
        NOW,
      );

      expect(stepResult.outcome).toMatchObject({
        status: 'failed',
        code: 'errored',
        reason: `was answered 200 by https://dba.example.com/review, but Spotlight could not read the answer${error === null ? '' : `: ${error}`}`,
      });
    },
  );

  it('takes out its token in any spelling, also from the start of a long answer', async () => {
    const spelled = [...TOKEN]
      .map((each) => `\\u${each.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join('');
    const { requests: sending } = requests(
      async () =>
        new Response(`{"got":"${spelled}","findings":"${'x'.repeat(20_000)}"}`),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(JSON.stringify(stepResult)).not.toContain('u0063');
    expect(fieldOf(stepResult.outcome, 'output')).toMatch(
      /^\{"got":"\[secret\]","findings":"x/,
    );
  });

  it('takes out its token and password from an error that comes with an answer', async () => {
    const url = 'http://user:pa55word@dba.internal/';
    const calls = network();
    vi.mocked(calls.answered).mockResolvedValueOnce(
      answeredWith('{}', { error: `bad ${TOKEN} for ${url}, me:x@y` }),
    );
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );

    const stepResult = await sending.sent(
      hookRequest({ fromNetwork: true, url }),
      TOKEN,
      NOW,
    );

    expect(fieldOf(stepResult.outcome, 'reason')).toMatch(
      /read the answer: bad \[secret\] for \[secret\],/,
    );
    expect(JSON.stringify(stepResult)).not.toMatch(/pa55word|callback_token/);
  });

  it.each([
    [1_000, 'done'],
    [1_001, 'failed'],
  ])('reads JSON of %d levels: %s', async (levels, status) => {
    const { requests: sending } = requests(
      async () =>
        new Response(
          `{"a":${'['.repeat(levels - 1)}${']'.repeat(levels - 1)}}`,
        ),
    );

    expect(
      (await sending.sent(hookRequest(), TOKEN, NOW)).outcome,
    ).toMatchObject({ status });
  });

  it('says which headers of a request from the network are confidential, and takes out a password sent back', async () => {
    const calls = network();
    vi.mocked(calls.answered).mockResolvedValueOnce(
      answeredWith(`{"got":"${btoa('user:pa55word')} pa55word"}`),
    );
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );

    const stepResult = await sending.sent(
      hookRequest({
        fromNetwork: true,
        url: 'http://user:pa55word@dba.internal/',
      }),
      TOKEN,
      NOW,
    );

    expect(stepResult.outcome).toMatchObject({
      output: { got: '[secret] [secret]' },
    });
    expect(calls.queue).toHaveBeenCalledWith(
      'workspace_1',
      expect.objectContaining({
        confidentialHeaders: [
          'authorization',
          'spotlight-callback-token',
          'webhook-signature',
        ],
      }),
      expect.any(Date),
    );
  });

  it('fails a call whose answer stops early, in place of keeping part of it', async () => {
    const { requests: sending } = requests(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"allow": tr'));
              controller.error(new Error('the connection reset'));
            },
          }),
          { status: 200 },
        ),
    );

    const stepResult = await sending.sent(hookRequest(), TOKEN, NOW);

    expect(stepResult.outcome).not.toMatchObject({ status: 'done' });
    expect(JSON.stringify(stepResult.outcome)).toContain(
      'the connection reset',
    );
  });

  it('carries an OIDC token that binds the message and its body', async () => {
    const {
      fetch,
      signed,
      requests: sending,
    } = requests(async () => new Response('{}', { status: 200 }));

    await sending.sent(
      hookRequest({ signing: { kind: 'oidc', audience: 'https://dba' } }),
      TOKEN,
      NOW,
    );

    expect(sentHeaders(fetch).authorization).toBe('Bearer jwt');
    expect(signed).toHaveBeenCalledWith({
      audience: 'https://dba',
      subject: 'hook:workspace_1/team_1/dba-review',
      occurrence: 'occurrence_1',
      message: sentHeaders(fetch)['webhook-id'],
      bodyDigest: createHash('sha256')
        .update(hookRequest().body)
        .digest('base64url'),
    });
  });

  it('reads a deny reason from the answer', async () => {
    const { requests: sending } = requests(
      async () =>
        new Response('{"deny":"drops a column in use"}', { status: 200 }),
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      denyReason: 'drops a column in use',
    });
  });

  it('fails a step answered outside 2xx, saying so', async () => {
    const { requests: sending } = requests(
      async () => new Response('down', { status: 503 }),
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'server-error',
        reason: 'was answered 503 by https://dba.example.com/review',
      },
      trace: { status: 503, failed: true },
    });
  });

  it.each([
    [404, 'rejected'],
    [401, 'rejected'],
    [429, 'throttled'],
    [408, 'throttled'],
    [500, 'server-error'],
  ])('types an answer of %i as %s', async (status, code) => {
    const { requests: sending } = requests(
      async () => new Response('no', { status }),
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: { status: 'failed', code },
    });
  });

  it('names the firing it was sent for, so a reply can carry the chain back', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}', { status: 200 }),
    );

    await sending.sent(
      hookRequest({
        instance: { ...INSTANCE, firing: HookFiringId.of('firing_1') },
      }),
      TOKEN,
      NOW,
    );

    expect(sentHeaders(fetch)['spotlight-cause']).toBe('firing_1');
  });

  it('sends nothing when a hook that signs with OIDC finds no key to sign with', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      undefined,
      SECRET,
      unlimited,
      unscoped,
      false,
    );

    await expect(
      sending.sent(
        hookRequest({ signing: { kind: 'oidc', audience: 'https://dba' } }),
        TOKEN,
        NOW,
      ),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'not-allowed',
        reason: 'needs a key to sign its OIDC token. This deployment has none',
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('names no firing for a hook before an event', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}', { status: 200 }),
    );

    await sending.sent(hookRequest(), TOKEN, NOW);

    expect(sentHeaders(fetch)['spotlight-cause']).toBeUndefined();
  });

  it('sends nothing when the workspace calls other services too often, and says so', async () => {
    const { requests: sending, fetch } = requests(
      async () => new Response('{}'),
      network(),
      undefined,
      SECRET,
      { perSecond: 50, take: async () => false },
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'throttled',
        reason:
          'this workspace sends more than 50 requests each second to other services',
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails a step it could not send, saying why', async () => {
    const { requests: sending } = requests(async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error(''), { code: 'ECONNREFUSED' }),
      });
    });

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'unreachable',
        reason:
          'could not reach https://dba.example.com/review: nothing answered there',
      },
    });
  });

  it('never sends to a host the deployment does not allow', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      ['slack.com'],
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: { status: 'failed', code: 'not-allowed' },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never sends to a host the workspace does not allow, and says so', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      undefined,
      SECRET,
      unlimited,
      scopedTo('slack.com'),
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'not-allowed',
        reason:
          "Outbound call to dba.example.com blocked. Host is not on the workspace's allowed list.",
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails the step, to try again, when it cannot read the workspace list', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      undefined,
      SECRET,
      unlimited,
      {
        within: async () => {
          throw new OutboundHostsUnreadError('ws_1', 'connection lost');
        },
        withinFresh: async () => {
          throw new OutboundHostsUnreadError('ws_1', 'connection lost');
        },
      },
    );

    await expect(
      sending.sent(hookRequest(), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        code: 'unavailable',
        reason:
          "Spotlight could not read the workspace's allowed hosts: connection lost",
      },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends to a host the workspace allows', async () => {
    const { fetch, requests: sending } = requests(
      async () => new Response('{}'),
      network(),
      undefined,
      SECRET,
      unlimited,
      scopedTo('*.example.com'),
    );

    await sending.sent(hookRequest(), TOKEN, NOW);

    expect(fetch).toHaveBeenCalledOnce();
  });

  it('has a host of the workspace send a request from its network, and waits for it before an event', async () => {
    const {
      fetch,
      calls,
      requests: sending,
    } = requests(async () => new Response('{}'));

    const stepResult = await sending.sent(
      hookRequest({
        url: 'http://dba.acme.internal/',
        fromNetwork: true,
        placement: RunnerPlacement.of(['vpc-internal']),
      }),
      TOKEN,
      NOW,
    );

    expect(fetch).not.toHaveBeenCalled();
    expect(calls.queue).toHaveBeenCalledWith(
      'workspace_1',
      expect.objectContaining({
        url: 'http://dba.acme.internal/',
        runners: ['vpc-internal'],
        headers: expect.objectContaining({
          'webhook-signature': expect.stringMatching(/^v1,/) as unknown,
        }) as unknown,
      }),
      new Date(NOW.getTime() + 10_000),
    );
    expect(stepResult.outcome).toEqual({
      name: HookStepName.of('check'),
      status: 'done',
      output: { ok: true },
    });
  });

  it('says which hosts it waited for when none answered', () => {
    const { requests: sending } = requests(async () => new Response('{}'));

    expect(
      sending.unanswered(
        hookRequest({
          fromNetwork: true,
          placement: RunnerPlacement.of(['eu', 'vpc-internal']),
        }),
        NOW,
      ).outcome,
    ).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining(
        'no host with the label eu or vpc-internal answered in time',
      ) as unknown,
    });
  });

  it('suspends a request a host sends after an event, and resumes it', async () => {
    const calls = network();
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );

    const first = await sending.sent(
      hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
      TOKEN,
      NOW,
    );

    expect(first.outcome).toEqual({
      name: HookStepName.of('check'),
      status: 'waiting',
      call: 'call_1',
      until: new Date(NOW.getTime() + 2 * 60 * 1000),
    });
    await expect(
      sending.resumed(
        hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
        waitingOf(first.outcome),
        NOW,
      ),
    ).resolves.toBeNull();

    vi.mocked(calls.stateOf).mockResolvedValueOnce({
      kind: 'answered',
      response: {
        status: 204,
        headers: {},
        body: new Uint8Array(),
        mayBeCut: false,
        ms: 30,
        error: null,
      },
    });

    await expect(
      sending.resumed(
        hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
        waitingOf(first.outcome),
        NOW,
      ),
    ).resolves.toMatchObject({
      outcome: { status: 'done' },
      trace: { status: 204, ms: 30 },
    });
  });

  it('fails a request whose answer a host may have cut, at once and resumed', async () => {
    const calls = network();
    const cut = {
      kind: 'answered' as const,
      response: {
        status: 200,
        headers: {},
        body: new TextEncoder().encode('{"findings":"!'),
        mayBeCut: true,
        ms: 30,
        error: null,
      },
    };
    vi.mocked(calls.answered).mockResolvedValueOnce(cut);
    vi.mocked(calls.stateOf).mockResolvedValueOnce(cut);
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );
    const failed = {
      outcome: {
        status: 'failed',
        code: 'too-large',
        output: '{"findings":"!',
      },
    };

    await expect(
      sending.sent(hookRequest({ fromNetwork: true }), TOKEN, NOW),
    ).resolves.toMatchObject(failed);
    await expect(
      sending.resumed(
        hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
        {
          name: HookStepName.of('check'),
          status: 'waiting',
          call: 'call_1',
          until: new Date(NOW.getTime() + 60_000),
        },
        NOW,
      ),
    ).resolves.toMatchObject(failed);
  });

  it('fails a resumed request whose call ended unanswered', async () => {
    const calls = network();
    vi.mocked(calls.stateOf).mockResolvedValueOnce({
      kind: 'expired',
      claimed: false,
    });
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );
    const waiting: WaitingHookStep = {
      name: HookStepName.of('check'),
      status: 'waiting',
      call: 'call_1',
      until: new Date(NOW.getTime() + 60_000),
    };

    await expect(
      sending.resumed(
        hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
        waiting,
        NOW,
      ),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        reason: expect.stringMatching(
          /no host of the workspace answered/,
        ) as unknown,
      },
    });
  });

  it('reads the answer to a request that the hook cannot write any more', async () => {
    const calls = network();
    vi.mocked(calls.stateOf).mockResolvedValueOnce({
      kind: 'answered',
      response: {
        status: 500,
        headers: {},
        body: new Uint8Array(),
        mayBeCut: false,
        ms: 30,
        error: null,
      },
    });
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );
    const unwritten = {
      ...hookRequest({ fromNetwork: true, waitMode: 'suspend' }),
      url: null,
      body: null,
      placement: null,
    };

    await expect(
      sending.resumed(
        unwritten,
        {
          name: HookStepName.of('check'),
          status: 'waiting',
          call: 'call_1',
          until: new Date(NOW.getTime() + 60_000),
        },
        NOW,
      ),
    ).resolves.toMatchObject({
      outcome: { status: 'failed', reason: 'was answered 500 by its address' },
      trace: { target: 'unknown address', request: { body: null } },
    });
    expect(sending.unanswered(unwritten, NOW).outcome).toMatchObject({
      reason:
        'could not reach its address: no host of the workspace answered in time',
    });
  });

  it('fails a request no host answered in time', async () => {
    const calls = network();
    vi.mocked(calls.answered).mockResolvedValueOnce({
      kind: 'expired',
      claimed: false,
    });
    const { requests: sending } = requests(
      async () => new Response('{}'),
      calls,
    );

    await expect(
      sending.sent(hookRequest({ fromNetwork: true }), TOKEN, NOW),
    ).resolves.toMatchObject({
      outcome: {
        status: 'failed',
        reason: expect.stringMatching(
          /no host of the workspace answered/,
        ) as unknown,
      },
    });
  });
});
