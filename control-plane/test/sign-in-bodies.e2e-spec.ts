import { gzipSync } from 'node:zlib';

import { CLI_CLIENT_ID } from '@identity/infrastructure/auth/auth';
import { SIGN_IN_BODY_BYTES } from '@identity/infrastructure/auth/sign-in-body';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { addressOf, httpServerOf } from './support/http-server';

const STREAMED = { duplex: 'half' };

const DEVICE_CODE = '/api/auth/device/code';

const taking = (bytes: number): string => {
  const empty = JSON.stringify({ client_id: CLI_CLIENT_ID, padding: '' });

  return JSON.stringify({
    client_id: CLI_CLIENT_ID,
    padding: 'a'.repeat(bytes - empty.length),
  });
};

describe('the body of a request to sign in (e2e)', () => {
  let app: INestApplication;

  const send = async (
    body: string | Uint8Array<ArrayBuffer> | ReadableStream,
    headers: Record<string, string> = {},
    path = DEVICE_CODE,
  ) => {
    const { port } = addressOf(httpServerOf(app));
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
      // The types leave out what a stream needs.
      ...STREAMED,
    });

    return { status: answer.status, body: (await answer.json()) as unknown };
  };

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('is read as it came when it is small', async () => {
    const { status, body } = await send(taking(100));

    expect(status).toBe(200);
    expect(body).toHaveProperty('user_code');
    expect((await send(taking(SIGN_IN_BODY_BYTES))).status).toBe(200);
    expect((await send('{not json')).status).toBe(400);
    expect((await send('{"client_id":"é 🚀"}')).status).toBe(400);
  });

  it('may be left out', async () => {
    const { port } = addressOf(httpServerOf(app));

    for (const type of [undefined, 'application/json']) {
      const answer = await fetch(`http://127.0.0.1:${port}/api/auth/sign-out`, {
        method: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          ...(type !== undefined && { 'content-type': type }),
        },
      });

      expect(answer.status).toBe(200);
    }
  });

  it('is refused when it is large, whether or not it says so', async () => {
    const large = taking(SIGN_IN_BODY_BYTES + 1);

    expect((await send(large)).status).toBe(413);
    expect((await send(new Blob([large]).stream())).status).toBe(413);
    expect((await send(large, {}, '/api/auth/nothing-here')).status).toBe(413);
    expect(
      (
        await send(large, {
          'content-type': 'application/x-www-form-urlencoded',
        })
      ).status,
    ).toBe(413);
  });

  it('is refused when it is compressed', async () => {
    expect(
      (
        await send(new Uint8Array(gzipSync(taking(100))), {
          'content-encoding': 'gzip',
        })
      ).status,
    ).toBe(415);
  });
});
