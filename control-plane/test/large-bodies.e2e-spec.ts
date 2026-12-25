import { createHmac, randomUUID } from 'node:crypto';
import { request as requestTo } from 'node:http';
import { gzipSync } from 'node:zlib';

import type { INestApplication } from '@nestjs/common';
import { ORDINARY_BODY_BYTES } from '@platform/http/body-limits';
import { controllerRoutesOf } from '@platform/http/controller-routes';
import { ACCEPTS_LARGE_BODY } from '@platform/http/decorators/accepts-large-body.decorator';
import { API_PREFIX } from '@platform/http/routes';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served } from './support/app';
import { addressOf, httpServerOf } from './support/http-server';

const WEBHOOK_SECRET = 'e2e-webhook-secret';

const NOT_JSON = '{not json';

const WRONG_SIGNATURE = 'sha256=00';

const signatureOf = (body: string | Buffer): string =>
  `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')}`;

const sending = (
  app: INestApplication,
  headers: Record<string, string> = {},
) => {
  let answer: (status: number | undefined) => void = () => {};
  const answered = new Promise<number | undefined>((resolve) => {
    answer = resolve;
  });
  const request = requestTo(
    {
      port: addressOf(httpServerOf(app)).port,
      host: '127.0.0.1',
      method: 'POST',
      path: '/api/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-github-delivery': randomUUID(),
        'x-hub-signature-256': WRONG_SIGNATURE,
        ...headers,
      },
    },
    (response) => {
      response.resume();
      answer(response.statusCode);
    },
  );
  request.on('error', () => {
    answer(undefined);
  });

  return { request, answered };
};

describe('who has a large body read (e2e)', () => {
  let app: INestApplication;

  const largeRoutes = (): readonly string[] =>
    controllerRoutesOf(app)
      .filter((route) => route.marked(ACCEPTS_LARGE_BODY))
      .map(
        ({ segments }) =>
          `/${[API_PREFIX, ...segments.map((each) => (each.startsWith(':') ? randomUUID() : each))].join('/')}`,
      );

  const toGitHub = (body: string, headers: Record<string, string>) =>
    served(app)
      .post('/api/webhooks/github')
      .set({
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-github-delivery': randomUUID(),
        ...headers,
      })
      .send(body);

  // A body that says how it is encoded counts as a large one.
  const largeToGitHub = () =>
    toGitHub('{}', {
      'content-encoding': 'identity',
      'x-hub-signature-256': WRONG_SIGNATURE,
    });

  const signed = (
    body: string,
    headers: Record<string, string> = {},
  ): Promise<Response> =>
    toGitHub(body, { 'x-hub-signature-256': signatureOf(body), ...headers });

  beforeAll(async () => {
    app = await openApp(undefined, {
      env: { GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  // Whoever reads the body finds that it is no JSON, and answers 400.
  it('reads no body of a sender that it does not know, wherever a large one is accepted', async () => {
    const routes = largeRoutes();
    const answers = await Promise.all(
      routes.map(async (route) => {
        const { status } = await served(app)
          .post(route)
          .set('content-type', 'application/json')
          .send(NOT_JSON);

        return [route, status] as const;
      }),
    );

    expect(routes.length).toBeGreaterThan(8);
    expect(
      answers.filter(([, status]) => status !== 401 && status !== 404),
    ).toEqual([]);
    expect((await toGitHub(NOT_JSON, {})).status).toBe(401);
    expect(
      (await toGitHub(NOT_JSON, { 'x-hub-signature-256': signatureOf('{}') }))
        .status,
    ).toBe(401);
  });

  it('answers a signed delivery as it always did', async () => {
    const statusOf = async (answer: Promise<Response>) => (await answer).status;

    await expect(statusOf(signed('{"zen":"One."}'))).resolves.toBe(204);
    await expect(statusOf(signed('\uFEFF{"zen":"One."}'))).resolves.toBe(204);
    await expect(
      statusOf(
        signed('{"zen":"One."}', {
          'content-type': 'application/json; charset=UTF-8',
        }),
      ),
    ).resolves.toBe(204);
    await expect(
      statusOf(
        signed('payload=%7B%22zen%22%3A1%7D', {
          'content-type': 'application/x-www-form-urlencoded',
        }),
      ),
    ).resolves.toBe(204);

    for (const body of [NOT_JSON, '5', 'null', '"text"']) {
      await expect(statusOf(signed(body))).resolves.toBe(400);
    }

    await expect(
      statusOf(signed('{}', { 'content-type': 'text/plain' })),
    ).resolves.toBe(401);
    await expect(
      statusOf(
        signed('{}', { 'content-type': 'application/json; charset=latin1' }),
      ),
    ).resolves.toBe(415);
  });

  it('checks the signature of the very bytes that came', async () => {
    const body = Buffer.concat([
      Buffer.from('{"zen":"'),
      Buffer.from([0xff]),
      Buffer.from('"}'),
    ]);

    for (const [signature, status] of [
      [signatureOf(body), 204],
      [signatureOf(body.toString()), 401],
    ] as const) {
      const delivery = sending(app, { 'x-hub-signature-256': signature });
      delivery.request.end(body);

      expect(await delivery.answered).toBe(status);
    }
  });

  it('takes a signed delivery larger than an ordinary request, compressed or not', async () => {
    const body = JSON.stringify({ text: 'a'.repeat(ORDINARY_BODY_BYTES) });

    expect((await signed(body)).status).toBe(204);

    const compressed = sending(app, {
      'content-encoding': 'gzip',
      'x-hub-signature-256': signatureOf(body),
    });
    compressed.request.end(gzipSync(body));

    expect(await compressed.answered).toBe(204);
  });

  it('receives two large bodies of unknown senders at once, and lets small ones pass', async () => {
    const [first, second] = [sending(app), sending(app)];

    for (const { request } of [first, second]) {
      request.write('{"text":"');
    }
    await vi.waitFor(async () => {
      const { status, headers } = await largeToGitHub();

      expect(status).toBe(503);
      expect(headers['retry-after']).toBe('60');
    }, 20_000);
    expect((await signed('{"zen":"One."}')).status).toBe(204);

    // Nobody can have signed these, so they do not wait.
    for (const path of ['github', 'nobody', 'w/acme/t/platform/linear']) {
      expect(
        (
          await served(app)
            .post(`/api/webhooks/${path}`)
            .set({
              'content-type': 'application/json',
              'content-encoding': 'identity',
              ...(path !== 'github' && {
                'x-hub-signature-256': WRONG_SIGNATURE,
              }),
            })
            .send('{}')
        ).status,
      ).toBe(401);
    }

    const waiting = largeToGitHub();
    first.request.destroy();
    expect((await waiting).status).toBe(401);

    second.request.end('"}');
    expect(await second.answered).toBe(401);
    expect((await largeToGitHub()).status).toBe(401);
  });
});
