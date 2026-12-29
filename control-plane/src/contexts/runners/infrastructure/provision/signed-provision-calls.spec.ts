import { createHmac } from 'node:crypto';

import { scopedTo } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { OutboundGuard } from '@platform/outbound/outbound-guard';
import type { ProvisionCall } from '@runners/application/ports/provision-calls.port';
import { ProvisionUrl } from '@runners/domain/value-objects/provision-url.vo';
import { SignedProvisionCalls } from '@runners/infrastructure/provision/signed-provision-calls';
import { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { describe, expect, it, type Mock, vi } from 'vitest';

const SECRET = SigningSecret.of(
  `whsec_${Buffer.from('k'.repeat(32)).toString('base64')}`,
);

const AT = new Date('2026-09-24T10:00:00.000Z');

const calling = (
  url = 'https://provision.example.com/runs',
  owner: ProvisionCall['owner'] = 'workspace',
): ProvisionCall => ({
  owner,
  url: ProvisionUrl.of(url),
  secret: SECRET,
  messageId: 'runner_1',
  at: AT,
  pool: 'sandboxes',
  workspaceId: 'ws_1',
  work: { kind: 'run', runId: 'run_1' },
  tags: { taskId: 'task_1' },
  labels: ['sandbox'],
  image: 'ghcr.io/acme/widgets:1',
  runnerId: 'runner_1',
  token: 'one-run-token',
  claimBy: new Date('2026-09-24T10:05:00.000Z'),
  egress: null,
});

type Fetch = typeof globalThis.fetch;

interface SentRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstSent = (fetch: Mock<Fetch>): SentRequest => {
  if (fetch.mock.calls.length === 0) {
    throw new Error('expected a provision call');
  }
  const [url, init] = fetch.mock.calls[0];
  const headers = init?.headers;
  if (
    typeof url !== 'string' ||
    typeof init?.body !== 'string' ||
    headers === undefined ||
    headers instanceof Headers ||
    Array.isArray(headers)
  ) {
    throw new Error('expected a signed provision call');
  }

  return { url, headers, body: init.body };
};

const sentData = (sent: SentRequest): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(sent.body);
  if (!isRecord(parsed) || !isRecord(parsed.data)) {
    throw new Error('expected a provision call with data');
  }

  return parsed.data;
};

const calls = (
  answer: () => Promise<Response>,
  settings: { hosts?: string[]; workspaceHosts?: string[] } = {},
) => {
  const fetch = vi.fn<Fetch>(answer);

  return {
    fetch,
    provision: new SignedProvisionCalls(
      {
        spotlightUrl: 'https://app.usespotlight.tech',
        guard: new OutboundGuard(
          HostAllowList.listed(
            (settings.hosts ?? ['example.com', '*.example.com']).join(','),
          ),
        ),
        scope: scopedTo(...(settings.workspaceHosts ?? [])),
      },
      fetch,
    ),
  };
};

describe('SignedProvisionCalls', () => {
  it('posts nothing to a host the workspace does not allow, and says so', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
      { workspaceHosts: ['hooks.example.com'] },
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'not-allowed',
      detail:
        'This workspace’s outbound allow-list doesn’t include provision.example.com.',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts a call to the provisioner of the deployment under the deployment’s allow-list only', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
      { workspaceHosts: ['hooks.example.com'] },
    );

    await expect(
      provision.call(calling(undefined, 'deployment')),
    ).resolves.toEqual({ outcome: 'accepted' });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('posts nothing to a provisioner of the deployment that the deployment does not allow', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
      { hosts: ['hooks.example.com'] },
    );

    await expect(
      provision.call(calling(undefined, 'deployment')),
    ).resolves.toEqual({
      outcome: 'not-allowed',
      detail:
        'This deployment’s outbound allow-list doesn’t include provision.example.com.',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('posts the run, its labels, its image and a one-run token, signed with the pool secret', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'accepted',
    });

    const sent = firstSent(fetch);
    const { url } = sent;
    const signed = `${sent.headers['webhook-id']}.${sent.headers['webhook-timestamp']}.${sent.body}`;

    expect(url).toBe('https://provision.example.com/runs');
    expect(sent.headers['webhook-signature']).toBe(
      `v1,${createHmac('sha256', SECRET.key).update(signed).digest('base64')}`,
    );
    expect(JSON.parse(sent.body)).toEqual({
      type: 'work.provision',
      timestamp: '2026-09-24T10:00:00.000Z',
      data: {
        kind: 'run',
        runId: 'run_1',
        stackId: null,
        diffId: null,
        taskId: 'task_1',
        workspaceId: 'ws_1',
        pool: 'sandboxes',
        labels: ['sandbox'],
        image: 'ghcr.io/acme/widgets:1',
        runner: { id: 'runner_1', token: 'one-run-token', egress: null },
        spotlightUrl: 'https://app.usespotlight.tech',
        claimBy: '2026-09-24T10:05:00.000Z',
      },
    });
  });

  it('names the change stack when the runner is wanted for a check', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
    );

    await provision.call({
      ...calling(),
      work: { kind: 'check', stackId: 'stack_1', runId: 'run_1' },
      tags: {},
    });

    const sent = firstSent(fetch);

    expect(sentData(sent)).toMatchObject({
      kind: 'check',
      stackId: 'stack_1',
      diffId: null,
      runId: 'run_1',
    });
    expect(sentData(sent)).not.toHaveProperty('taskId');
  });

  it('names no run when the runner is wanted for work of no run', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
    );

    await provision.call({
      ...calling(),
      work: { kind: 'diff', diffId: 'diff_1' },
      tags: {},
    });

    const sent = firstSent(fetch);

    expect(sentData(sent)).toMatchObject({
      kind: 'diff',
      stackId: null,
      diffId: 'diff_1',
      runId: null,
    });
  });

  it('names no image when the work requests the default one', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
    );

    await provision.call({ ...calling(), image: null });

    const sent = firstSent(fetch);

    expect(sentData(sent).image).toBeNull();
  });

  it('gives the runner the egress to go out through and its proxy credential', async () => {
    const { fetch, provision } = calls(
      async () => new Response(null, { status: 202 }),
    );

    await provision.call({
      ...calling(),
      egress: {
        url: 'https://egress.example.com',
        credential: 'proxy-credential',
        traffic: 'bound',
      },
    });

    const sent = firstSent(fetch);

    expect(sentData(sent).runner).toEqual({
      id: 'runner_1',
      token: 'one-run-token',
      egress: {
        url: 'https://egress.example.com',
        credential: 'proxy-credential',
        traffic: 'bound',
      },
    });
  });

  it('says what the endpoint answered when it fails', async () => {
    const { provision } = calls(
      async () => new Response('no capacity', { status: 503 }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'http-error',
      detail: 'Provision URL answered 503. Response: no capacity',
    });
  });

  it('passes on the reason when the pool declines the work', async () => {
    const { provision } = calls(async () =>
      Response.json(
        {
          type: 'work.declined',
          reason: '  This workspace has used its free run-hours.  ',
        },
        { status: 422 },
      ),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'declined',
      detail: 'This workspace has used its free run-hours.',
    });
  });

  it('keeps at most 500 characters of a reason', async () => {
    const { provision } = calls(async () =>
      Response.json(
        { type: 'work.declined', reason: 'x'.repeat(600) },
        { status: 422 },
      ),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'declined',
      detail: 'x'.repeat(500),
    });
  });

  it.each([
    ['no JSON', 'unprocessable'],
    ['another type', JSON.stringify({ type: 'other', reason: 'no' })],
    ['no reason', JSON.stringify({ type: 'work.declined' })],
    ['an empty reason', JSON.stringify({ type: 'work.declined', reason: ' ' })],
  ])('takes a 422 with %s as an HTTP error', async (_, body) => {
    const { provision } = calls(
      async () => new Response(body, { status: 422 }),
    );

    await expect(provision.call(calling())).resolves.toMatchObject({
      outcome: 'http-error',
    });
  });

  it('takes a decline body with another status as an HTTP error', async () => {
    const { provision } = calls(async () =>
      Response.json({ type: 'work.declined', reason: 'No.' }, { status: 403 }),
    );

    await expect(provision.call(calling())).resolves.toMatchObject({
      outcome: 'http-error',
    });
  });

  it('takes the pool as full when the provision URL answers 429', async () => {
    const { provision } = calls(
      async () => new Response('slow down', { status: 429 }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'full',
      retryAfterMs: null,
    });
  });

  it('passes on how long a 429 asks Spotlight to wait, in seconds', async () => {
    const { provision } = calls(
      async () =>
        new Response('slow down', {
          status: 429,
          headers: { 'retry-after': '120' },
        }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'full',
      retryAfterMs: 120_000,
    });
  });

  it('reads a Retry-After date against the answer’s own Date', async () => {
    const { provision } = calls(
      async () =>
        new Response('slow down', {
          status: 429,
          headers: {
            date: 'Sun, 20 Dec 2026 20:00:00 GMT',
            'retry-after': 'Sun, 20 Dec 2026 20:00:45 GMT',
          },
        }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'full',
      retryAfterMs: 45_000,
    });
  });

  it('ignores a Retry-After it cannot read', async () => {
    const { provision } = calls(
      async () =>
        new Response('slow down', {
          status: 429,
          headers: { 'retry-after': '1.5' },
        }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'full',
      retryAfterMs: null,
    });
  });

  it('takes a 429 with work.not-ready as an answer about this work, with its reason and its Retry-After', async () => {
    const { provision } = calls(async () =>
      Response.json(
        { type: 'work.not-ready', reason: ' The image is being prepared. ' },
        { status: 429, headers: { 'retry-after': '15' } },
      ),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'not-ready',
      detail: 'The image is being prepared.',
      retryAfterMs: 15_000,
    });
  });

  it('takes a work.not-ready without Retry-After too', async () => {
    const { provision } = calls(async () =>
      Response.json(
        { type: 'work.not-ready', reason: 'Not yet.' },
        { status: 429 },
      ),
    );

    await expect(provision.call(calling())).resolves.toMatchObject({
      outcome: 'not-ready',
      retryAfterMs: null,
    });
  });

  it.each([
    { type: 'work.not-ready' },
    { type: 'work.not-ready', reason: '  ' },
    { type: 'work.not-ready', reason: 15 },
    { type: 'work.declined', reason: 'No.' },
    { reason: 'Not yet.' },
    null,
  ])('takes the pool as full when a 429 says %j', async (body) => {
    const { provision } = calls(async () =>
      Response.json(body, { status: 429, headers: { 'retry-after': '15' } }),
    );

    await expect(provision.call(calling())).resolves.toEqual({
      outcome: 'full',
      retryAfterMs: 15_000,
    });
  });

  it('takes a 422 with work.not-ready as an HTTP error', async () => {
    const { provision } = calls(async () =>
      Response.json(
        { type: 'work.not-ready', reason: 'Not yet.' },
        { status: 422 },
      ),
    );

    await expect(provision.call(calling())).resolves.toMatchObject({
      outcome: 'http-error',
    });
  });

  it('says the endpoint could not be reached', async () => {
    const { provision } = calls(async () => {
      throw new TypeError('fetch failed');
    });

    await expect(provision.call(calling())).resolves.toMatchObject({
      outcome: 'unreachable',
      detail: 'fetch failed',
    });
  });

  it('calls no host the deployment does not allow', async () => {
    const { fetch, provision } = calls(async () => new Response(null));

    await expect(
      provision.call(calling('https://elsewhere.test/runs')),
    ).resolves.toMatchObject({ outcome: 'not-allowed' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
