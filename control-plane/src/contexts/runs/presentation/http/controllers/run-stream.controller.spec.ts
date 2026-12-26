import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import type { MessageEvent } from '@nestjs/common';
import { AccessRechecks } from '@platform/access/access-rechecks';
import type { WatchRunStream } from '@runs/application/services/watch-run-stream.service';
import { RunStreamController } from '@runs/presentation/http/controllers/run-stream.controller';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ADA = { id: 'user_ada', email: 'ada@example.com', name: 'Ada' };
const KEEPALIVE_MS = 20_000;

const watching = async () => {
  const so = { signedIn: true, mayWatch: async () => true };
  const left = vi.fn<() => void>();
  const controller = new RunStreamController(
    partial<WatchRunStream>({
      open: async () => ({
        attempt: 1,
        mayStillWatch: () => so.mayWatch(),
        follow: () => left,
      }),
    }),
    partial<SessionReaderPort>({
      read: async () => (so.signedIn ? ADA : null),
    }),
    new AccessRechecks(partial<LoggerPort>({ warn: () => undefined })),
  );
  const heard: MessageEvent[] = [];
  const on = { so, left, heard, ended: false };
  const events = await controller.watch('run_1', ADA, { cookie: 'a' });
  events.subscribe({
    next: (event) => heard.push(event),
    complete: () => {
      on.ended = true;
    },
  });

  return on;
};

describe('RunStreamController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes on for a person who may still watch the run', async () => {
    const on = await watching();

    await vi.advanceTimersByTimeAsync(3 * KEEPALIVE_MS);

    expect(on.ended).toBe(false);
    expect(on.heard.map((each) => each.type)).toEqual([
      'keepalive',
      'keepalive',
      'keepalive',
    ]);
  });

  it.each([
    [
      'may not watch the run any more',
      { signedIn: true, mayWatch: async () => false },
    ],
    ['signed out', { signedIn: false, mayWatch: async () => true }],
  ])(
    'ends at the next keepalive for a person who %s',
    async (_what, change) => {
      const on = await watching();

      Object.assign(on.so, change);
      await vi.advanceTimersByTimeAsync(KEEPALIVE_MS);

      expect(on.ended).toBe(true);
      expect(on.left).toHaveBeenCalledOnce();
    },
  );

  it('goes on while nobody can say whether the person may watch', async () => {
    const on = await watching();

    on.so.mayWatch = async () => {
      throw new Error('the database is gone');
    };
    await vi.advanceTimersByTimeAsync(3 * KEEPALIVE_MS);

    expect(on.ended).toBe(false);
  });
});
