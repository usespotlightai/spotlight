import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { taskKeys } from '@/hooks/api/taskQueries';
import { lineKeys } from '@/hooks/api/useLines';
import { ownQueryCache } from '@/lib/query-cache';
import { withSentRequest } from '@/lib/request-failure';
import { savedTaskWrites } from '@/lib/saved-task-writes';
import { toast } from '@/lib/toast';

type Sent = {
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
};

const api = vi.hoisted(() => ({
  assignTask: vi.fn<(options: Sent) => Promise<unknown>>(),
  moveTask: vi.fn<(options: Sent) => Promise<unknown>>(),
  readTask: vi.fn<(options: Sent) => Promise<unknown>>(),
  readBoardChanges: vi.fn<(options: Sent) => Promise<unknown>>(),
}));

const browserStorage = vi.hoisted(() => ({
  saved: new Map<string, unknown>(),
  broken: false,
  failures: 0,
  slow: null as Promise<void> | null,
}));

vi.mock('@/lib/api', () => api);
vi.mock('idb-keyval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('idb-keyval')>()),
  get: async (key: string) => browserStorage.saved.get(key),
  update: async (key: string, changed: (saved: unknown) => unknown) => {
    if (browserStorage.broken || browserStorage.failures > 0) {
      browserStorage.failures -= 1;
      throw new Error('The disk is full.');
    }

    await browserStorage.slow;
    browserStorage.saved.set(key, changed(browserStorage.saved.get(key)));
  },
}));

const failure = (status: number | null) =>
  withSentRequest(
    { message: 'Someone moved this task first.' },
    status === null ? undefined : new Response(null, { status }),
    new Request('http://localhost/api/teams/team_1/lines/l/tasks/a/move'),
  );

const IDLE = {
  id: 'a',
  title: 'Fix the queue',
  stationId: 'backlog',
  revision: 3,
  progress: null,
  awaitingReview: null,
  hold: null,
  blocks: [],
  blockedBy: [],
};

const MOVE = {
  kind: 'move',
  teamId: 'team_1',
  lineId: 'line_1',
  taskId: 'a',
  revision: 3,
  stationId: 'done',
  afterTaskId: null,
} as const;

const signedInBrowser = () => {
  const client = new QueryClient();
  client.setQueryData(lineKeys.forTeam('team_1'), [
    { stations: [{ id: 'done', harness: null }] },
  ]);
  client.setQueryData(taskKeys.forTeam('team_1'), [IDLE]);

  return client;
};

const sentAs = () =>
  api.moveTask.mock.calls.map(
    ([options]) => options.headers?.['Spotlight-User'],
  );

beforeEach(() => {
  for (const each of Object.values(api)) {
    each.mockReset();
  }

  browserStorage.saved.clear();
  browserStorage.broken = false;
  browserStorage.slow = null;
  browserStorage.failures = 0;
  api.readBoardChanges.mockResolvedValue({
    data: { whole: true, tasks: [], removed: [], position: '1' },
  });
});

describe('the writes of a person', () => {
  beforeEach(() => {
    ownQueryCache('user_1');
  });

  it('are sent under that person’s name, and never by the next person who signs in', async () => {
    const client = signedInBrowser();
    api.moveTask.mockRejectedValue(failure(null));
    expect(await savedTaskWrites(client).write(MOVE)).toBe('kept');
    expect(sentAs()).toEqual(['user_1']);

    ownQueryCache('user_2');
    await savedTaskWrites(client).flush();
    expect(savedTaskWrites(client).unconfirmed()).toEqual([]);
    expect(sentAs()).toEqual(['user_1']);

    ownQueryCache('user_1');
    await savedTaskWrites(client).flush();
    expect(sentAs()).toEqual(['user_1', 'user_1']);
  });

  it('are kept in memory, and sent once, when the browser storage fails', async () => {
    browserStorage.broken = true;
    const writes = savedTaskWrites(signedInBrowser());
    api.moveTask.mockRejectedValueOnce(failure(null));
    expect(await writes.write(MOVE)).toBe('kept');

    api.moveTask.mockResolvedValue({ data: { ...IDLE, revision: 4 } });
    await writes.flush();
    await writes.flush();

    expect(api.moveTask).toHaveBeenCalledTimes(2);
  });

  it('are not stored by a browser storage that answers too late', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer = () => {};
    browserStorage.slow = new Promise((resolve) => {
      answer = resolve;
    });
    api.moveTask.mockResolvedValue({ data: { ...IDLE, revision: 4 } });
    const written = savedTaskWrites(signedInBrowser()).write(MOVE);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await written).toBe('confirmed');

    answer();
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();

    expect([...browserStorage.saved.values()].flat()).toEqual([]);
    expect(api.moveTask).toHaveBeenCalledOnce();
  });

  it('are not left for another tab when the browser storage fails after it stored them', async () => {
    let answer = (_: unknown) => {};
    api.moveTask.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const written = savedTaskWrites(signedInBrowser()).write(MOVE);
    await vi.waitFor(() => expect(api.moveTask).toHaveBeenCalledOnce());
    browserStorage.failures = 1;
    answer({ data: { ...IDLE, revision: 4 } });

    expect(await written).toBe('confirmed');
    await vi.waitFor(() =>
      expect([...browserStorage.saved.values()].flat()).toEqual([]),
    );
  });

  it('replace only the assignee that the person saw', async () => {
    const told = vi.spyOn(toast, 'add').mockReturnValue('toast');
    const writes = savedTaskWrites(signedInBrowser());
    api.assignTask.mockRejectedValueOnce(failure(null));
    await writes.write({
      kind: 'assign',
      teamId: 'team_1',
      taskId: 'a',
      assignee: { id: 'ada', name: 'Ada', image: null },
      was: null,
    });

    api.assignTask.mockRejectedValueOnce(failure(409));
    api.readTask.mockResolvedValueOnce({
      data: { ...IDLE, assignee: { id: 'bea', name: 'Bea', image: null } },
    });
    await writes.flush();

    expect(api.assignTask.mock.calls.map(([options]) => options.body)).toEqual([
      { assigneeId: 'ada', expectedAssigneeId: null },
      { assigneeId: 'ada', expectedAssigneeId: null },
    ]);
    expect(told).toHaveBeenCalledOnce();
  });
});

describe('a move whose answer was lost', () => {
  let writes: ReturnType<typeof savedTaskWrites>;
  let told: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    told = vi.spyOn(toast, 'add').mockReturnValue('toast');
    writes = savedTaskWrites(signedInBrowser());

    api.moveTask.mockRejectedValueOnce(failure(null));
    await writes.write(MOVE);
  });

  it('is kept', () => {
    expect(writes.unconfirmed()).toMatchObject([MOVE]);
  });

  it('asks the server to start and stop no agent, now that the board can be old', async () => {
    api.moveTask.mockResolvedValueOnce({ data: { ...IDLE, revision: 4 } });
    await writes.flush();

    expect(api.moveTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ onlyWithoutAgent: true }) as unknown,
      }),
    );
  });

  it('waits when the server did it but its answer cannot be read', async () => {
    api.moveTask.mockRejectedValueOnce(failure(200));
    await writes.flush();

    expect(writes.unconfirmed()).toHaveLength(1);
    expect(told).not.toHaveBeenCalled();
  });

  it('counts as done when the task is where the person moved it', async () => {
    api.moveTask.mockRejectedValueOnce(failure(409));
    api.readTask.mockResolvedValueOnce({
      data: { ...IDLE, stationId: 'done' },
    });

    await writes.flush();

    await vi.waitFor(() => expect(writes.unconfirmed()).toEqual([]));
    expect(told).not.toHaveBeenCalled();
  });

  it('is refused, and says so, when someone else moved the task', async () => {
    api.moveTask.mockRejectedValueOnce(failure(409));
    api.readTask.mockResolvedValueOnce({
      data: { ...IDLE, stationId: 'checks' },
    });

    await writes.flush();

    expect(writes.unconfirmed()).toEqual([]);
    expect(told).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: 'Couldn’t move “Fix the queue”',
        description: 'Someone else already moved this task.',
      }),
    );
  });

  it('waits when the session has ended or the server restarts', async () => {
    api.moveTask.mockRejectedValueOnce(failure(401));
    await writes.flush();
    api.moveTask.mockRejectedValueOnce(failure(503));
    await writes.flush();

    expect(writes.unconfirmed()).toHaveLength(1);
    expect(told).not.toHaveBeenCalled();
  });
});
