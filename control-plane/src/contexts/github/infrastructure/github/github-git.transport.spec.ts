import { Readable } from 'node:stream';

import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import { GitHubGitTransport } from '@github/infrastructure/github/github-git.transport';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const REPOSITORY = Repository.of('acme/docs');

const access = partial<RepositoryAccessPort>({
  credential: vi.fn(async () => ({
    username: 'x-access-token',
    password: 'tok_1',
  })),
});

const logger = partial<LoggerPort>({
  warn: vi.fn(),
});

const CALL = {
  method: 'POST',
  path: '/git-upload-pack',
  search: '',
  headers: { authorization: 'Bearer runner', 'content-type': 'x-git' },
  body: null,
} as const;

describe('GitHubGitTransport', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('throws GitHubUnansweredError with the cause when fetch fails', async () => {
    const cause = new Error('other side closed');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause });
      }),
    );

    const failure = await new GitHubGitTransport(access, logger)
      .call(WORKSPACE, REPOSITORY, CALL)
      .catch((error: unknown) => error);

    if (!(failure instanceof GitHubUnansweredError)) {
      throw new Error('expected a GitHubUnansweredError');
    }
    expect(failure.kind).toBe('upstream-error');
    expect(failure.cause).toBeInstanceOf(TypeError);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('returns the answer and drops the caller authorization', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => ({
      status: 200,
      headers: new Headers({ 'content-type': 'x-git-result' }),
      body: null,
    }));
    vi.stubGlobal('fetch', fetcher);

    const answer = await new GitHubGitTransport(access, logger).call(
      WORKSPACE,
      REPOSITORY,
      CALL,
    );

    const init = firstOf(fetcher.mock.calls)?.[1];
    expect(answer).toEqual({
      status: 200,
      headers: { 'content-type': 'x-git-result' },
      body: null,
    });
    expect(new Headers(init?.headers).get('authorization')).toMatch(/^Basic /);
  });

  describe('a pack', () => {
    const MINUTE = 60_000;

    const signalOf = (init: RequestInit): AbortSignal => {
      if (!init.signal) {
        throw new Error('expected a signal');
      }

      return init.signal;
    };

    // As fetch does, the body fails once the signal aborts.
    const packOf = async (parts: number) => {
      let left = parts;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: RequestInit) => {
          const signal = signalOf(init);

          return new Response(
            new ReadableStream<Uint8Array>(
              {
                start: (controller) => {
                  signal.addEventListener('abort', () =>
                    controller.error(signal.reason),
                  );
                },
                pull: (controller) => {
                  if (left === 0) {
                    controller.close();
                    return;
                  }
                  left -= 1;
                  controller.enqueue(new Uint8Array([left]));
                },
              },
              { highWaterMark: 0 },
            ),
          );
        }),
      );
      const { body } = await new GitHubGitTransport(access, logger).call(
        WORKSPACE,
        REPOSITORY,
        CALL,
      );

      if (!(body instanceof Readable)) {
        throw new Error('expected a stream');
      }

      return body;
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('comes whole to a reader who takes hours, as long as it goes on', async () => {
      const got: number[] = [];
      const body: AsyncIterable<Uint8Array> = await packOf(30);

      for await (const part of body) {
        got.push(...part);
        await vi.advanceTimersByTimeAsync(9 * MINUTE);
      }

      expect(got).toEqual(Array.from({ length: 30 }, (_, at) => 29 - at));
      expect(vi.getTimerCount()).toBe(0);
    });

    it('breaks off after ten minutes in which its reader took nothing', async () => {
      const body = await packOf(1_000);
      const failed = vi.fn();
      body.on('error', failed);
      await new Promise((resolve) => {
        body.once('readable', resolve);
      });
      body.read();

      await vi.advanceTimersByTimeAsync(9 * MINUTE);
      expect(failed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2 * MINUTE);

      expect(failed).toHaveBeenCalledOnce();
      expect(body.destroyed).toBe(true);
    });

    it('keeps no timer once its reader leaves', async () => {
      const body = await packOf(1_000);
      await new Promise((resolve) => {
        body.once('readable', resolve);
      });

      body.destroy();

      await vi.waitFor(() => {
        expect(vi.getTimerCount()).toBe(0);
      });
    });
  });
});
