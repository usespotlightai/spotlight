import { createServer, get, type Server } from 'node:http';
import { setImmediate as turn } from 'node:timers/promises';

import type { GitAnswerDto } from '@work/application/dto/git-call.dto';
import { writeGitAnswer } from '@work/presentation/http/git-answer';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHUNK = 64 * 1024;

const CHUNKS = 1_600;

describe('writeGitAnswer', () => {
  let server: Server | undefined;

  const answering = async (body: GitAnswerDto['body']) => {
    const written = vi.fn();
    const failed = vi.fn();
    server = createServer((_request, response) => {
      const outgoing = Object.assign(response, {
        status: (code: number) => {
          response.statusCode = code;

          return outgoing;
        },
      });
      writeGitAnswer(
        { status: 203, headers: { 'content-type': 'x/pack' }, body },
        outgoing,
      ).then(written, failed);
    });
    const listening = server;
    await new Promise<void>((resolve) => {
      listening.listen(0, '127.0.0.1', resolve);
    });
    const address = listening.address();
    const port = typeof address === 'object' ? address?.port : undefined;

    return { url: `http://127.0.0.1:${port}/`, written, failed };
  };

  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<unknown>((resolve) => {
      server?.close(resolve);
    });
  });

  it('writes the status, the headers and all of the body', async () => {
    const { url, written } = await answering(
      (async function* () {
        yield Buffer.from('PA');
        yield Buffer.from('CK');
      })(),
    );
    const answer = await fetch(url);

    expect(answer.status).toBe(203);
    expect(answer.headers.get('content-type')).toBe('x/pack');
    expect(await answer.text()).toBe('PACK');
    expect(written).toHaveBeenCalledOnce();
  });

  it('writes an answer without a body', async () => {
    const { url } = await answering(null);

    expect(await (await fetch(url)).text()).toBe('');
  });

  it('takes no more of a pack than its reader does, and lets go of it once the reader leaves', async () => {
    let taken = 0;
    let letGo = false;
    const { url, written, failed } = await answering(
      (async function* () {
        try {
          for (; taken < CHUNKS; taken += 1) {
            yield Buffer.alloc(CHUNK);
            await turn();
          }
        } finally {
          letGo = true;
        }
      })(),
    );
    const request = get(url);
    request.on('error', () => {});
    await new Promise((resolve) => {
      request.on('response', resolve);
    });

    let before = -1;
    await vi.waitFor(
      () => {
        const now = taken;
        const still = now === before;
        before = now;
        expect(still).toBe(true);
      },
      { interval: 200, timeout: 4_000 },
    );
    expect(taken).toBeLessThan(CHUNKS / 2);

    request.destroy();
    await vi.waitFor(() => {
      expect(letGo).toBe(true);
      expect(written).toHaveBeenCalledOnce();
    });
    expect(failed).not.toHaveBeenCalled();
  });

  it('breaks off an answer that broke off itself, so nobody takes it for whole', async () => {
    const { url, failed } = await answering(
      (async function* () {
        yield Buffer.from('PA');
        await turn();
        throw new Error('GitHub hung up');
      })(),
    );

    await expect(fetch(url).then((answer) => answer.text())).rejects.toThrow(
      'terminated',
    );
    expect(failed).toHaveBeenCalledWith(new Error('GitHub hung up'));
  });
});
