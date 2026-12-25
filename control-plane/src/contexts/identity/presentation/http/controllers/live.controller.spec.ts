import type { SessionReaderPort } from '@identity/application/ports/session-reader.port';
import { LiveController } from '@identity/presentation/http/controllers/live.controller';
import type { MessageEvent } from '@nestjs/common';
import type { QueryBus } from '@nestjs/cqrs';
import { AccessRechecks } from '@platform/access/access-rechecks';
import { KEEPALIVE_MS, type LiveStreams } from '@platform/live/live-streams';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ADA = { id: 'user_ada', email: 'ada@example.com', name: 'Ada' };

const RECHECK_MS = 2 * KEEPALIVE_MS;

const watching = async (random = 0.5) => {
  const so = {
    signedIn: true,
    workspaces: async (): Promise<readonly string[]> => ['ws_1', 'ws_2'],
  };
  const messages = new Subject<MessageEvent>();
  const open = vi.fn<LiveStreams['open']>(() => messages);
  const read = vi.fn(async () => (so.signedIn ? ADA : null));
  const controller = new LiveController(
    partial<QueryBus>({
      execute: vi.fn(() => so.workspaces()) as QueryBus['execute'],
    }),
    partial<LiveStreams>({ open }),
    partial<SessionReaderPort>({ read }),
    new AccessRechecks(partial<LoggerPort>({ warn: () => undefined })),
    () => random,
  );
  const heard: MessageEvent[] = [];
  const on = { so, open, read, messages, heard, ended: false };
  const events = await controller.watch(ADA, { cookie: 'a' });
  events.subscribe({
    next: (event) => heard.push(event),
    complete: () => {
      on.ended = true;
    },
  });

  return on;
};

describe('LiveController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes on for a person who may still view the workspaces, also when they joined another', async () => {
    const on = await watching();

    on.so.workspaces = async () => ['ws_3', 'ws_2', 'ws_1'];
    await vi.advanceTimersByTimeAsync(3 * RECHECK_MS);
    on.messages.next({ type: 'changed', data: {} });

    expect(on.ended).toBe(false);
    expect(on.heard).toHaveLength(1);
    expect(on.open.mock.calls[0]?.[0]).toEqual([
      'person:user_ada',
      'workspace:ws_1',
      'workspace:ws_2',
    ]);
    expect(on.read).toHaveBeenCalledWith({ cookie: 'a' }, { extend: false });
  });

  it.each([
    [
      'may not view one of the workspaces any more',
      { workspaces: async () => ['ws_2'] },
    ],
    ['signed out', { signedIn: false }],
  ])('ends at the next check for a person who %s', async (_what, change) => {
    const on = await watching();

    Object.assign(on.so, change);
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    on.messages.next({ type: 'changed', data: {} });

    expect(on.ended).toBe(true);
    expect(on.heard).toEqual([]);
    expect(on.messages.observed).toBe(false);
  });

  it('asks at every second keepalive, the first time after a random part of that', async () => {
    const on = await watching(0.25);

    await vi.advanceTimersByTimeAsync(RECHECK_MS / 4 - 1);
    expect(on.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(on.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RECHECK_MS - 1);
    expect(on.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(on.read).toHaveBeenCalledTimes(2);
  });

  it('goes on while nobody can say whether the person may watch', async () => {
    const on = await watching();

    on.so.workspaces = async () => {
      throw new Error('the database is gone');
    };
    await vi.advanceTimersByTimeAsync(3 * RECHECK_MS);

    expect(on.ended).toBe(false);
  });
});
