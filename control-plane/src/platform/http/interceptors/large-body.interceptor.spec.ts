import {
  createServer,
  type IncomingMessage,
  request as requestTo,
  type Server,
} from 'node:http';
import { connect, type Socket } from 'node:net';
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
  let guarding: Promise<void>;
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
    guarding = Promise.resolve();
    sockets = [];
    const ofAnyone = new LargeBodyOfAnyoneInterceptor();
    const ofKnown = new LargeBodyInterceptor();
    server = createServer((request: Received, response) => {
      arrived += 1;
      sockets.push(request.socket);
      void guarding
        .then(() =>
          (request.url === '/known' ? ofKnown : ofAnyone).intercept(
            new ExecutionContextHost([request, response]),
            { handle: () => of(null) },
          ),
        )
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

  it('holds nothing of a compressed body whose sender left', async () => {
    const compressed = gzipSync('{"a":1}');
    const { request, answered } = send({ 'content-encoding': 'gzip' });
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
  });

  it('refuses a compressed body of a sender that the guards let in', async () => {
    const { request, answered } = send(
      { 'content-encoding': 'gzip' },
      '/known',
    );
    request.end(gzipSync('{"a":1}'));

    expect((await answered)?.status).toBe(415);
  });

  it.each(
    ['/', '/known'].flatMap((path) =>
      [
        { what: 'half a body', sent: '{"a"', leaves: 'hangs up' },
        { what: 'nothing', sent: '', leaves: 'hangs up' },
        { what: 'a whole body', sent: '{"a":1}', leaves: 'hangs up' },
        { what: 'a whole body', sent: '{"a":1}', leaves: 'ends' },
      ].map((each) => ({ path, ...each })),
    ),
  )(
    'does not go on without a body where one sent $what and $leaves while the guards ask, at $path',
    async ({ path, sent, leaves }) => {
      let letIn = () => {};
      guarding = new Promise((resolve) => {
        letIn = resolve;
      });
      const address = server.address();
      const sender = connect(
        typeof address === 'object' ? (address?.port ?? 0) : 0,
        '127.0.0.1',
      );
      sender.on('error', () => {});
      sender.write(
        `POST ${path} HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 7\r\n\r\n${sent}`,
      );
      await begun(1);
      const left = new Promise((resolve) => {
        sockets[0]?.once(leaves === 'ends' ? 'end' : 'close', resolve);
      });

      if (leaves === 'ends') {
        sender.end();
      } else {
        sender.destroy();
      }

      await left;
      letIn();
      await vi.waitFor(() => {
        expect(settled).toBe(1);
      });
      expect(bodies).toEqual([]);
    },
  );

  it('gives a large body the time that 10 Mbit/s need, and a minute at most', async () => {
    const leftAfter = async (bytes: number, ms: number) => {
      const before = settled;
      const { request } = send({ 'content-length': String(bytes) });
      request.write('{');
      await begun(arrived + 1);
      await vi.advanceTimersByTimeAsync(ms - 1_000);
      expect(settled).toBe(before);
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.waitFor(() => {
        expect(settled).toBe(before + 1);
      });
    };

    await leftAfter(25_000_000, 40_000);
    await leftAfter(64_000_000, 60_000);
  });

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
