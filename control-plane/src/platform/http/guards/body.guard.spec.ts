import { createServer, type IncomingMessage, type Server } from 'node:http';
import { connect } from 'node:net';
import { gzipSync } from 'node:zlib';

import {
  BadRequestException,
  HttpException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import {
  ANONYMOUS_BODY_BYTES,
  ANONYMOUS_BODY_VALUES,
  ORDINARY_BODY_BYTES,
} from '@platform/http/body-limits';
import { ACCEPTS_LARGE_BODY } from '@platform/http/decorators/accepts-large-body.decorator';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { BodyGuard } from '@platform/http/guards/body.guard';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Received = IncomingMessage & { body?: unknown; rawBody?: Buffer };

class Routes {
  guarded(): void {}

  @AllowAnonymous()
  open(): void {}

  @SetMetadata(ACCEPTS_LARGE_BODY, true)
  large(): void {}
}

const READ = 204;

const FORM = 'application/x-www-form-urlencoded';

const textOf = (bytes: number): string => `{"a":"${'a'.repeat(bytes - 8)}"}`;

const listOf = (values: number): string =>
  `[${Array.from({ length: values }, () => '0').join(',')}]`;

describe('BodyGuard', () => {
  let server: Server;
  let read: { body: unknown; raw: string | undefined }[];
  let refused: unknown[];
  let guarding: Promise<void>;

  const sent = async (
    route: keyof Routes,
    body: string | Buffer,
    headers: Record<string, string> = {},
  ): Promise<number> => {
    const address = server.address();
    const port = typeof address === 'object' ? address?.port : undefined;
    const answer = await fetch(`http://127.0.0.1:${port}/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : new Uint8Array(body),
    });

    return answer.status;
  };

  const handlerAt = (url: string | undefined): (() => void) => {
    const routes = new Routes();

    return url === '/open'
      ? routes.open
      : url === '/large'
        ? routes.large
        : routes.guarded;
  };

  beforeEach(async () => {
    read = [];
    refused = [];
    guarding = Promise.resolve();
    const guard = new BodyGuard(new Reflector());
    server = createServer((request: Received, response) => {
      void guarding
        .then(() =>
          guard.canActivate(
            new ExecutionContextHost(
              [request, response],
              Routes,
              handlerAt(request.url),
            ),
          ),
        )
        .then(
          () => {
            read.push({
              body: request.body,
              raw: request.rawBody?.toString(),
            });
            response.statusCode = READ;
          },
          (error: unknown) => {
            refused.push(error);
            response.statusCode =
              error instanceof HttpException ? error.getStatus() : 500;
          },
        )
        .finally(() => response.end());
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  it('reads JSON and forms, and keeps their bytes', async () => {
    expect(await sent('guarded', '{"a": 1}')).toBe(READ);
    expect(await sent('open', '{"a": 1}')).toBe(READ);
    expect(await sent('guarded', 'a[b]=1', { 'content-type': FORM })).toBe(
      READ,
    );

    expect(read).toEqual([
      { body: { a: 1 }, raw: '{"a": 1}' },
      { body: { a: 1 }, raw: '{"a": 1}' },
      { body: { a: { b: '1' } }, raw: 'a[b]=1' },
    ]);
  });

  it('leaves what is neither, and what its route receives', async () => {
    expect(await sent('guarded', '{}', { 'content-type': 'text/plain' })).toBe(
      READ,
    );
    expect(await sent('large', '{not json')).toBe(READ);

    expect(read).toEqual([
      { body: undefined, raw: undefined },
      { body: undefined, raw: undefined },
    ]);
  });

  it('reads the form that a route for large bodies gets', async () => {
    expect(await sent('large', 'a=1', { 'content-type': FORM })).toBe(READ);
    expect(read).toEqual([{ body: { a: '1' }, raw: 'a=1' }]);
  });

  it('lets a request without a body pass', async () => {
    expect(await sent('guarded', '')).toBe(READ);
  });

  it('refuses a body that it cannot read', async () => {
    expect(await sent('guarded', '{not json')).toBe(400);
    expect(await sent('guarded', '5')).toBe(400);
    expect(
      await sent('guarded', '{}', {
        'content-type': 'application/json; charset=latin1',
      }),
    ).toBe(415);
  });

  it('takes less from anyone than from who the guards let in', async () => {
    expect(await sent('open', textOf(ANONYMOUS_BODY_BYTES))).toBe(READ);
    expect(await sent('open', textOf(ANONYMOUS_BODY_BYTES + 1))).toBe(413);
    expect(await sent('guarded', textOf(ORDINARY_BODY_BYTES))).toBe(READ);
    expect(await sent('guarded', textOf(ORDINARY_BODY_BYTES + 1))).toBe(413);

    expect(await sent('open', listOf(ANONYMOUS_BODY_VALUES))).toBe(READ);
    // It is no JSON either, but nobody reads that far.
    expect(await sent('open', `${listOf(ANONYMOUS_BODY_VALUES + 1)}x`)).toBe(
      413,
    );
    expect(await sent('guarded', listOf(ANONYMOUS_BODY_VALUES + 1))).toBe(READ);
  });

  it('asks for a charset it can read only where there is a body', async () => {
    const address = server.address();
    const port = typeof address === 'object' ? address?.port : undefined;
    const headers = { 'content-type': 'application/json; charset=utf8' };

    expect(
      (await fetch(`http://127.0.0.1:${port}/guarded`, { headers })).status,
    ).toBe(READ);
    expect(await sent('guarded', '{}', headers)).toBe(415);
  });

  describe('of a slow sender', () => {
    const begun = (route: keyof Routes, type: string) => {
      const address = server.address();
      const sender = connect(
        typeof address === 'object' ? (address?.port ?? 0) : 0,
        '127.0.0.1',
      );
      sender.on('error', () => {});
      const arrived = new Promise((resolve) => {
        server.once('request', (request: IncomingMessage) =>
          request.once('data', resolve),
        );
      });
      sender.write(
        `POST /${route} HTTP/1.1\r\nhost: x\r\ncontent-type: ${type}\r\ncontent-length: 100\r\n\r\n{`,
      );

      return arrived;
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.each(['application/json', FORM])(
      'waits 20 seconds for a body that anyone can send, as %s',
      async (type) => {
        await begun('open', type);
        await vi.advanceTimersByTimeAsync(19_000);
        expect(refused).toEqual([]);

        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => {
          expect(refused).toHaveLength(1);
        });
        expect(read).toEqual([]);
      },
    );

    it('has more time where the guards let the sender in', async () => {
      await begun('guarded', 'application/json');
      await vi.advanceTimersByTimeAsync(60_000);

      expect(refused).toEqual([]);
    });

    it('keeps no timer for a body that came', async () => {
      expect(await sent('open', '{}')).toBe(READ);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('refuses a compressed body', async () => {
    const compressed = { 'content-encoding': 'gzip' };

    expect(await sent('guarded', gzipSync('{}'), compressed)).toBe(415);
    expect(
      await sent('guarded', gzipSync('a=1'), {
        ...compressed,
        'content-type': FORM,
      }),
    ).toBe(415);
  });

  describe('for a sender who leaves while the guards ask', () => {
    const leftAfter = async (
      route: keyof Routes,
      headers: string,
      sent: string,
      leaves: 'ends' | 'destroy',
    ): Promise<void> => {
      let letIn = () => {};
      guarding = new Promise((resolve) => {
        letIn = resolve;
      });
      const left = new Promise((resolve) => {
        server.once('request', ({ socket }: IncomingMessage) => {
          socket.once(leaves === 'ends' ? 'end' : 'close', resolve);
          leaving();
        });
      });
      const address = server.address();
      const sender = connect(
        typeof address === 'object' ? (address?.port ?? 0) : 0,
        '127.0.0.1',
      );
      const leaving = () => {
        if (leaves === 'ends') {
          sender.end();
        } else {
          sender.destroy();
        }
      };
      sender.on('error', () => {});
      sender.write(
        `POST /${route} HTTP/1.1\r\nhost: x\r\n${headers}\r\n${sent}`,
      );
      await left;
      letIn();
      await vi.waitFor(() => {
        expect(read.length + refused.length).toBe(1);
      });
    };

    const JSON_OF_7 = 'content-type: application/json\r\ncontent-length: 7\r\n';

    it.each([
      ['guarded', JSON_OF_7, '{"a"', 'destroy'],
      ['guarded', JSON_OF_7, '', 'destroy'],
      ['guarded', JSON_OF_7, '{"a":1}', 'destroy'],
      ['guarded', JSON_OF_7, '{"a":1}', 'ends'],
      ['open', JSON_OF_7, '{"a"', 'destroy'],
      [
        'guarded',
        'content-type: application/json\r\ntransfer-encoding: chunked\r\n',
        '',
        'destroy',
      ],
      [
        'guarded',
        `content-type: ${FORM}\r\ncontent-length: 3\r\n`,
        'a=1',
        'destroy',
      ],
    ] as const)(
      'does not go on without the body at %s, with %j and %j sent (%s)',
      async (route, headers, sent, leaves) => {
        await leftAfter(route, headers, sent, leaves);

        expect(read).toEqual([]);
        expect(refused).toEqual([new BadRequestException('The sender left')]);
      },
    );

    it.each(['', 'content-length: 0\r\n'])(
      'goes on where no body was announced: %j',
      async (headers) => {
        await leftAfter('guarded', headers, '', 'destroy');

        expect(refused).toEqual([]);
      },
    );
  });

  it('leaves what is no HTTP request', async () => {
    const context = new ExecutionContextHost([{}]);
    context.setType('ws');

    expect(await new BodyGuard(new Reflector()).canActivate(context)).toBe(
      true,
    );
  });
});
