import {
  createServer,
  type IncomingMessage,
  request as requestTo,
  type Server,
} from 'node:http';
import type { Socket } from 'node:net';
import { gzipSync } from 'node:zlib';

import { HttpException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { ORDINARY_BODY_BYTES } from '@platform/http/body-limits';
import {
  LargeBodyInterceptor,
  LargeBodyOfAnyoneInterceptor,
} from '@platform/http/interceptors/large-body.interceptor';
import { UnreadJson } from '@platform/http/unread-json';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Received = IncomingMessage & { body?: unknown; rawBody?: Buffer };

const RECEIVED = 204;

describe('receiving a large body that anyone can have sent', () => {
  let server: Server;
  let bodies: unknown[];
  let raws: unknown[];
  let arrived: number;
  let settled: number;
  let sockets: Socket[];

  const send = (headers: Record<string, string> = {}, path = '/') => {
    const address = server.address();
    const request = requestTo({
      host: '127.0.0.1',
      port: typeof address === 'object' ? address?.port : undefined,
      method: 'POST',
      path,
      headers: { 'content-type': 'application/json', ...headers },
    });
    const answered = new Promise<{
      status: number | undefined;
      retryAfter: string | undefined;
    } | null>((resolve) => {
      request.on('response', (answer) => {
        answer.resume();
        resolve({
          status: answer.statusCode,
          retryAfter: answer.headers['retry-after'],
        });
      });
      request.on('error', () => {
        resolve(null);
      });
    });

    return { request, answered };
  };

  const begun = async (count: number) => {
    await vi.waitFor(() => {
      expect(arrived).toBe(count);
    });
    // What the server does with a request once it arrived.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  };

  beforeEach(async () => {
    bodies = [];
    raws = [];
    arrived = 0;
    settled = 0;
    sockets = [];
    const ofAnyone = new LargeBodyOfAnyoneInterceptor();
    const ofKnown = new LargeBodyInterceptor();
    server = createServer((request: Received, response) => {
      arrived += 1;
      sockets.push(request.socket);
      void (request.url === '/known' ? ofKnown : ofAnyone)
        .intercept(new ExecutionContextHost([request, response]), {
          handle: () => of(null),
        })
        .then(
          () => {
            bodies.push(request.body);
            raws.push(request.rawBody);
            response.statusCode = RECEIVED;
          },
          (error: unknown) => {
            response.statusCode =
              error instanceof HttpException ? error.getStatus() : 500;
          },
        )
        .finally(() => {
          settled += 1;
          response.end();
        });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  it('leaves the body unread', async () => {
    const { request, answered } = send();
    request.end('{not json');

    expect((await answered)?.status).toBe(RECEIVED);
    expect(bodies).toEqual([expect.any(UnreadJson)]);
  });

  it.each(['/', '/known'])(
    'keeps the bytes as they came, at %s',
    async (path) => {
      const bytes = Buffer.from([
        ...Buffer.from('{"a":"'),
        0xff,
        ...Buffer.from('"}'),
      ]);
      const { request, answered } = send({}, path);
      request.end(bytes);

      expect((await answered)?.status).toBe(RECEIVED);
      expect(raws).toEqual([bytes]);
    },
  );

  it('reads the body of a sender that the guards let in, and refuses one that is no JSON', async () => {
    const [good, bad] = [send({}, '/known'), send({}, '/known')];
    good.request.end('{"a":1}');
    expect((await good.answered)?.status).toBe(RECEIVED);
    expect(bodies).toEqual([{ a: 1 }]);

    bad.request.end('{not json');
    expect((await bad.answered)?.status).toBe(400);
  });

  it('gives up a body that does not come in within 20 seconds, and its place with it', async () => {
    const slow = [send(), send()];
    slow.forEach(({ request }) => request.write('{'));
    await begun(2);

    let ended = 0;
    const answers = slow.map(async ({ answered }) => {
      const answer = await answered;
      ended += 1;

      return answer;
    });
    await vi.advanceTimersByTimeAsync(19_000);
    expect(ended).toBe(0);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(await Promise.all(answers)).toEqual([null, null]);

    const next = send();
    next.request.write('{');
    next.request.end('}');
    expect((await next.answered)?.status).toBe(RECEIVED);
  });

  it.each(['/', '/known'])(
    'holds nothing of a compressed body whose sender left, at %s',
    async (path) => {
      const compressed = gzipSync('{"a":1}');
      const { request, answered } = send({ 'content-encoding': 'gzip' }, path);
      request.write(compressed.subarray(0, compressed.length - 4));
      await begun(1);
      expect(settled).toBe(0);

      request.destroy();
      await answered;
      await vi.waitFor(() => {
        expect(settled).toBe(1);
      });
      expect(bodies).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('keeps no place for who left while waiting', async () => {
    const slow = [send(), send()];
    slow.forEach(({ request }) => request.write('{'));
    await begun(2);
    const gone = send({ 'content-encoding': 'gzip' });
    gone.request.write('{');
    await begun(3);
    const closed = new Promise((resolve) => {
      sockets[2]?.once('close', resolve);
    });
    gone.request.destroy();
    await closed;

    slow.forEach(({ request }) => request.end('}'));
    await Promise.all(slow.map(({ answered }) => answered));

    const [first, second] = [send(), send()];
    first.request.write('{');
    await begun(4);
    second.request.write('{');
    second.request.end('}');
    expect((await second.answered)?.status).toBe(RECEIVED);
    await vi.waitFor(() => {
      expect(settled).toBe(4);
    });
  });

  it.each([
    [{ 'content-length': String(ORDINARY_BODY_BYTES) }, true],
    [{ 'content-length': String(ORDINARY_BODY_BYTES + 1) }, false],
    [{ 'content-length': '2', 'content-encoding': 'identity' }, false],
    [{}, false],
  ])(
    'receives a body of %j beside two large ones: %s',
    async (headers: Record<string, string>, received) => {
      const slow = [send(), send()];
      slow.forEach(({ request }) => request.write('{'));
      await begun(2);

      const { request, answered } = send(headers);
      request.write('{}');
      await begun(3);

      if (received) {
        request.end(Buffer.alloc(ORDINARY_BODY_BYTES - 2));
      } else {
        await vi.advanceTimersByTimeAsync(5_000);
      }

      expect(await answered).toEqual(
        received
          ? { status: RECEIVED, retryAfter: undefined }
          : { status: 503, retryAfter: '60' },
      );
    },
  );
});
