import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createWriteQueue,
  type SavedWrite,
  type WriteChannel,
  type WriteNews,
} from '@/lib/write-queue';

type Write = {
  readonly id: string;
  readonly taskId: string;
  readonly base: number;
};

const OFFLINE = new Error('offline');
const REFUSED = new Error('refused');

const write = (id: string, taskId = id, base = 0): Write => ({
  id,
  taskId,
  base,
});

const browser = () => {
  let saved: readonly SavedWrite<Write>[] = [];
  let turn: Promise<void> = Promise.resolve();
  const listeners = new Map<object, (news: WriteNews<Write, number>) => void>();
  const sent: string[] = [];
  const server = {
    online: true,
    refuses: new Set<string>(),
    lacksFilesOf: new Set<string>(),
    revision: 0,
    answers: Promise.resolve(),
  };
  let tabs = 0;
  const late = vi.fn<(write: Write, error: unknown) => void>();

  const tab = (
    refresh: (writes: readonly Write[]) => Promise<void> = async () => {},
  ) => {
    const self = {};
    tabs += 1;
    const channel: WriteChannel<Write, number> = {
      tell: (news) => {
        for (const [each, heard] of listeners) {
          if (each !== self) {
            heard(news);
          }
        }
      },
      listen: (heard) => {
        listeners.set(self, heard);
        return () => listeners.delete(self);
      },
    };

    return createWriteQueue<Write, number>({
      tab: `tab ${tabs}`,
      storage: {
        list: async () => saved,
        change: async (changed) => {
          saved = changed(saved);
        },
      },
      channel,
      alone: (work) => {
        const mine = turn.then(work);
        turn = mine.catch(() => undefined);
        return mine;
      },
      send: async (each, { late: again }) => {
        await server.answers;

        if (!server.online) {
          throw OFFLINE;
        }

        if (server.refuses.has(each.id)) {
          throw REFUSED;
        }

        sent.push(`${each.id}@${each.base}${again ? ' again' : ''}`);
        server.revision += 1;
        return server.revision;
      },
      ready: async (each) => !server.lacksFilesOf.has(each.id),
      waitsFor: (later, earlier) => later.taskId === earlier.taskId,
      unreachable: (error) => error === OFFLINE,
      refresh,
      answered: () => {},
      rebased: (later, confirmed, answer) =>
        later.taskId === confirmed.taskId && later.base === confirmed.base
          ? { ...later, base: answer }
          : later,
      fallsWith: (later, refused) => later.taskId === refused.taskId,
      refusedLate: late,
      retryAfterMs: () => 60_000,
      onReachable: () => () => {},
    });
  };

  // The open tabs never hear of the end of their work, as after a crash.
  const crash = () => {
    turn = Promise.resolve();
    listeners.clear();
  };

  return { tab, sent, server, late, saved: () => saved, crash };
};

const idsOf = (writes: readonly Write[]) => writes.map((each) => each.id);

describe('the queue of unconfirmed writes', () => {
  let world: ReturnType<typeof browser>;

  beforeEach(() => {
    world = browser();
  });

  it('shows a write at once, and drops it only after the board was read again', async () => {
    let read = () => {};
    const queue = world.tab(
      () =>
        new Promise((resolve) => {
          read = resolve;
        }),
    );

    const result = queue.put(write('a'), { mayWait: true });
    expect(idsOf(queue.unconfirmed())).toEqual(['a']);

    expect(await result).toBe('confirmed');
    expect(world.saved()).toEqual([]);
    expect(idsOf(queue.unconfirmed())).toEqual(['a']);

    read();
    await vi.waitFor(() => expect(queue.unconfirmed()).toEqual([]));
  });

  it('keeps writes made offline, and sends them in order after the app starts again', async () => {
    world.server.online = false;
    const before = world.tab();
    expect(await before.put(write('a', 't'), { mayWait: true })).toBe('kept');
    expect(await before.put(write('b', 't'), { mayWait: true })).toBe('kept');

    world.server.online = true;
    const after = world.tab();
    after.start();

    await vi.waitFor(() => expect(world.saved()).toEqual([]));
    expect(world.sent).toEqual(['a@0 again', 'b@1 again']);
    await vi.waitFor(() => expect(after.unconfirmed()).toEqual([]));
  });

  it('sends others ahead of a write that is not ready, but nothing for the same task', async () => {
    world.server.lacksFilesOf.add('a');
    const queue = world.tab();

    expect(await queue.put(write('a', 't'), { mayWait: true })).toBe('kept');
    expect(await queue.put(write('b', 't'), { mayWait: true })).toBe('kept');
    expect(await queue.put(write('c', 'u'), { mayWait: true })).toBe(
      'confirmed',
    );
    await expect(
      queue.put(write('d', 't'), { mayWait: false }),
    ).rejects.toThrow(
      'Can’t save this change. Files from an earlier edit haven’t uploaded yet.',
    );
    expect(await queue.put(write('e', 'v'), { mayWait: false })).toBe(
      'confirmed',
    );
    expect(world.sent).toEqual(['c@0', 'e@0']);
    expect(idsOf(queue.kept())).toEqual(['a', 'b']);

    world.server.lacksFilesOf.clear();
    expect(await queue.flush()).toEqual([]);
    expect(world.sent.slice(2)).toEqual(['a@0 again', 'b@3 again']);
  });

  it('shows restored writes before the server can be reached', async () => {
    world.server.online = false;
    await world.tab().put(write('a'), { mayWait: true });

    const after = world.tab();
    after.start();

    await vi.waitFor(() => expect(idsOf(after.unconfirmed())).toEqual(['a']));
    expect(idsOf(after.kept())).toEqual(['a']);
  });

  it('tells apart the writes that wait for the server from those on their way', async () => {
    const queue = world.tab();
    world.server.online = false;
    const first = queue.put(write('a'), { mayWait: true });
    expect(queue.kept()).toEqual([]);

    await first;
    expect(idsOf(queue.kept())).toEqual(['a']);

    world.server.online = true;
    await queue.flush();
    expect(queue.kept()).toEqual([]);
  });

  it('fails at once, saving nothing, for a write that may not wait', async () => {
    world.server.online = false;
    const queue = world.tab();

    await expect(queue.put(write('a'), { mayWait: false })).rejects.toBe(
      OFFLINE,
    );

    expect(queue.unconfirmed()).toEqual([]);
    expect(world.saved()).toEqual([]);
  });

  it.each([true, false])(
    'reads the board again after a refusal, when it may wait: %s',
    async (mayWait) => {
      world.server.refuses.add('a');
      const refresh = vi.fn<() => Promise<void>>(async () => {});
      const queue = world.tab(refresh);

      await expect(queue.put(write('a'), { mayWait })).rejects.toBe(REFUSED);

      expect(refresh).toHaveBeenCalledOnce();
    },
  );

  it('tells the person who waits about a refusal, and sends the rest', async () => {
    world.server.refuses.add('a');
    const queue = world.tab();

    const [refused, sent] = await Promise.allSettled([
      queue.put(write('a'), { mayWait: true }),
      queue.put(write('b'), { mayWait: true }),
    ]);

    expect(refused).toMatchObject({ status: 'rejected', reason: REFUSED });
    expect(sent).toMatchObject({ status: 'fulfilled', value: 'confirmed' });
    expect(world.late).not.toHaveBeenCalled();
    expect(world.sent).toEqual(['b@0']);
  });

  it('reports a late refusal once, and drops the writes that depended on it', async () => {
    world.server.online = false;
    const queue = world.tab();
    await queue.put(write('a', 't'), { mayWait: true });
    await queue.put(write('b', 't'), { mayWait: true });
    await queue.put(write('c'), { mayWait: true });

    world.server.online = true;
    world.server.refuses.add('a');
    await queue.flush();

    expect(world.late).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'a' }),
      REFUSED,
    );
    expect(world.sent).toEqual(['c@0 again']);
    expect(world.saved()).toEqual([]);
  });

  it('sends each write once with two tabs open, and both tabs show it', async () => {
    const first = world.tab();
    const second = world.tab();
    first.start();
    second.start();

    const shown: string[][] = [];
    second.watch(() => shown.push(idsOf(second.unconfirmed())));

    await Promise.all([
      first.put(write('a'), { mayWait: true }),
      second.put(write('b'), { mayWait: true }),
    ]);

    expect(world.sent.toSorted()).toEqual(['a@0', 'b@0 again']);
    expect(shown.some((ids) => ids.includes('a'))).toBe(true);
    await vi.waitFor(() => expect(second.unconfirmed()).toEqual([]));
    await vi.waitFor(() => expect(first.unconfirmed()).toEqual([]));
  });

  it('keeps showing a confirmed write while the board cannot be read', async () => {
    let readable = false;
    const queue = world.tab(async () => {
      if (!readable) {
        throw OFFLINE;
      }
    });

    expect(await queue.put(write('a'), { mayWait: true })).toBe('confirmed');
    await Promise.resolve();
    expect(idsOf(queue.unconfirmed())).toEqual(['a']);

    readable = true;
    await queue.flush();
    await vi.waitFor(() => expect(queue.unconfirmed()).toEqual([]));
    expect(world.sent).toEqual(['a@0']);
  });

  it('moves a task again on the revision of the move before it, whichever way each was sent', async () => {
    const queue = world.tab(() => new Promise(() => {}));

    const first = queue.put(write('a', 't'), { mayWait: true });
    const second = queue.put(write('b', 't'), { mayWait: false });
    await Promise.all([first, second]);
    await queue.put(write('c', 't'), { mayWait: true });

    expect(world.sent).toEqual(['a@0', 'b@1', 'c@2']);
  });

  it('sends no direct write past saved writes that cannot be sent', async () => {
    const queue = world.tab();
    world.server.online = false;
    await queue.put(write('a', 't'), { mayWait: true });

    await expect(queue.put(write('b', 't'), { mayWait: false })).rejects.toBe(
      OFFLINE,
    );

    expect(world.sent).toEqual([]);
    expect(idsOf(queue.unconfirmed())).toEqual(['a']);
  });

  it('shows a write until a read that began after its confirmation has ended', async () => {
    const reads: (() => void)[] = [];
    const queue = world.tab(
      () =>
        new Promise((resolve) => {
          reads.push(resolve);
        }),
    );

    await queue.put(write('a'), { mayWait: true });
    await queue.put(write('b'), { mayWait: true });
    expect(reads).toHaveLength(1);

    reads[0]();
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    expect(idsOf(queue.unconfirmed())).toEqual(['b']);

    reads[1]();
    await vi.waitFor(() => expect(queue.unconfirmed()).toEqual([]));
  });

  it('tells the person once about a refusal that another tab got', async () => {
    const made = world.tab();
    const other = world.tab();
    made.start();
    other.start();
    world.server.online = false;
    await made.put(write('a', 't'), { mayWait: true });
    await made.put(write('b', 't'), { mayWait: true });

    world.server.online = true;
    world.server.refuses.add('a');
    await other.flush();

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(world.late).toHaveBeenCalledOnce();
    expect(made.unconfirmed()).toEqual([]);
  });

  it('tells the person about a refusal when the tab that made the write closed, also during its first try', async () => {
    let answer = () => {};
    world.server.answers = new Promise((resolve) => {
      answer = resolve;
    });
    void world
      .tab()
      .put(write('a'), { mayWait: true })
      .catch(() => undefined);
    await vi.waitFor(() => expect(world.saved()).toHaveLength(1));
    world.crash();
    world.server.refuses.add('a');
    answer();
    await world.tab().flush();

    await vi.waitFor(() =>
      expect(world.late).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'a' }),
        REFUSED,
      ),
    );
  });

  it('settles a write that another tab sent when no news of it arrives', async () => {
    world.server.online = false;
    const first = world.tab();
    await first.put(write('a'), { mayWait: true });
    world.server.online = true;
    await world.tab().flush();
    expect(idsOf(first.unconfirmed())).toEqual(['a']);

    expect(await first.flush()).toEqual([]);

    await vi.waitFor(() => expect(first.unconfirmed()).toEqual([]));
    expect(world.sent).toHaveLength(1);
  });

  it('sends a write as late when the tab that made it closed before the first try', async () => {
    let answer = () => {};
    world.server.answers = new Promise((resolve) => {
      answer = resolve;
    });
    const closing = world.tab();
    void closing.put(write('a'), { mayWait: true }).catch(() => undefined);
    void closing
      .put(write('b', 'task_2'), { mayWait: true })
      .catch(() => undefined);
    await vi.waitFor(() => expect(world.saved()).toHaveLength(2));
    world.crash();
    const next = world.tab();
    const flushed = next.flush();
    answer();
    await flushed;

    expect(world.sent.filter((each) => each.startsWith('b'))).toContain(
      'b@0 again',
    );
  });

  it('takes changes again in every tab after the person logs in again', async () => {
    const [first, second] = [world.tab(), world.tab()];
    first.start();
    second.start();
    await first.forget();
    await expect(second.put(write('a'), { mayWait: true })).rejects.toThrow(
      'Sign in to edit a task.',
    );

    first.start();

    expect(await second.put(write('b'), { mayWait: true })).toBe('confirmed');
  });

  it('gives the writes that could not be sent', async () => {
    world.server.online = false;
    const queue = world.tab();
    await queue.put(write('a'), { mayWait: true });

    expect(idsOf(await queue.flush())).toEqual(['a']);
    world.server.online = true;
    expect(await queue.flush()).toEqual([]);
  });

  it('sets no new try after it stopped', async () => {
    vi.useFakeTimers();

    try {
      let answer = () => {};
      world.server.answers = new Promise((resolve) => {
        answer = resolve;
      });
      const queue = world.tab();
      const stop = queue.start();
      const kept = queue.put(write('a'), { mayWait: true });
      await vi.advanceTimersByTimeAsync(0);

      stop();
      world.server.online = false;
      answer();
      expect(await kept).toBe('kept');

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets everything it holds, in every tab', async () => {
    world.server.online = false;
    const queue = world.tab();
    const other = world.tab();
    other.start();
    await queue.put(write('a'), { mayWait: true });
    expect(idsOf(other.unconfirmed())).toEqual(['a']);

    await queue.forget();

    expect(queue.unconfirmed()).toEqual([]);
    expect(other.unconfirmed()).toEqual([]);
    await expect(other.put(write('b'), { mayWait: true })).rejects.toThrow(
      'Sign in to edit a task.',
    );
    expect(world.saved()).toEqual([]);
  });
});
