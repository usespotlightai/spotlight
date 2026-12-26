import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { NewInboxWrite } from '@/lib/inbox-writes';
import { ownQueryCache } from '@/lib/query-cache';
import { withSentRequest } from '@/lib/request-failure';
import { savedInboxWrites, sentOrKept } from '@/lib/saved-inbox-writes';

const api = vi.hoisted(() => ({
  sendMessage:
    vi.fn<
      (options: { readonly body: Record<string, unknown> }) => Promise<unknown>
    >(),
  sendTaskMessage: vi.fn<(options: unknown) => Promise<unknown>>(),
  listInbox: vi.fn<() => Promise<unknown>>(),
  markInboxChatRead: vi.fn<(options: unknown) => Promise<unknown>>(),
}));
const saved = vi.hoisted(() => new Map<string, unknown>());
const closed = vi.hoisted(() => vi.fn<(id: string) => void>());
const added = vi.hoisted(() => vi.fn<(shown: unknown) => string>());

const upload = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>());

vi.mock('@/lib/device-files', () => ({
  uploadFromDevice: async (ids: readonly string[]) => {
    await Promise.all(ids.map(async (id) => upload(id)));
  },
  filesArrived: async (ids: readonly string[]) => {
    await Promise.all(ids.map(async (id) => upload(id)));
    return true;
  },
  forgetOnDevice: async () => {},
  watchDeviceFiles: () => () => {},
}));
vi.mock('@/lib/api', () => api);
vi.mock('@/lib/toast', () => ({ toast: { add: added, close: closed } }));
vi.mock('idb-keyval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('idb-keyval')>()),
  get: async (key: string) => saved.get(key),
  update: async (key: string, changed: (value: unknown) => unknown) => {
    saved.set(key, changed(saved.get(key)));
  },
}));

const failure = (status: number | null) =>
  withSentRequest(
    { message: 'The task has moved on.' },
    status === null ? undefined : new Response(null, { status }),
    new Request('http://localhost/api/teams/team_1/runs/run_1/messages'),
  );

const MESSAGE: NewInboxWrite = {
  kind: 'run-message',
  teamId: 'team_1',
  runId: 'run_1',
  body: 'Use the old key',
  attachments: [],
  files: [],
  after: 3,
  sentAt: 1,
};

const READ: NewInboxWrite = {
  kind: 'read',
  slug: 'acme',
  entry: { kind: 'chat', id: 'chat_1' },
  seen: 'before',
  part: null,
};

const offline = async () => {
  throw failure(null);
};

beforeEach(() => {
  for (const each of Object.values(api)) {
    each.mockReset().mockResolvedValue({ data: {} });
  }
  upload.mockReset().mockResolvedValue(undefined);
  added.mockReset().mockReturnValue('toast_1');
  closed.mockReset();
  saved.clear();
  localStorage.clear();
  ownQueryCache('ada');
});

const keptOffline = async (write: NewInboxWrite) => {
  const client = new QueryClient();
  api.sendMessage.mockRejectedValueOnce(failure(null));
  api.listInbox.mockRejectedValue(failure(null));

  expect(await sentOrKept(client, write, offline)).toBe('kept');

  return savedInboxWrites(client);
};

const sentBodies = () =>
  api.sendMessage.mock.calls.map(([options]) => options.body);

describe('a message', () => {
  it('is saved before its first try', async () => {
    let savedAtFirstTry = 0;
    api.sendMessage.mockImplementation(async () => {
      savedAtFirstTry = [...saved.values()].flat().length;
      return { data: {} };
    });
    const direct = vi.fn<() => Promise<void>>();

    expect(await sentOrKept(new QueryClient(), MESSAGE, direct)).toBe(
      'confirmed',
    );
    expect(savedAtFirstTry).toBe(1);
    expect(direct).not.toHaveBeenCalled();
    expect([...saved.values()].flat()).toEqual([]);
  });

  it('goes again with the same id, and then says what the person saw', async () => {
    const queue = await keptOffline({ ...MESSAGE, draftGeneration: 7 });
    expect(queue.kept()).toHaveLength(1);

    expect(await queue.flush()).toEqual([]);

    const [first, second] = sentBodies();
    expect(first).toMatchObject({ draftGeneration: 7 });
    expect(first).not.toHaveProperty('after');
    expect(second).toMatchObject({ id: first.id, after: 3 });
    expect(second).not.toHaveProperty('draftGeneration');
    expect(added).not.toHaveBeenCalled();
  });

  it('to a task without a run says late at which station the person saw the task', async () => {
    const client = new QueryClient();
    api.sendTaskMessage.mockRejectedValueOnce(failure(null));
    const write: NewInboxWrite = {
      ...MESSAGE,
      kind: 'task-message',
      taskId: 'task_1',
      stationId: 'station_1',
    };

    expect(await sentOrKept(client, write, offline)).toBe('kept');
    await savedInboxWrites(client).flush();

    expect(api.sendTaskMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: { teamId: 'team_1', taskId: 'task_1' },
        body: expect.objectContaining({
          after: 3,
          stationId: 'station_1',
        }) as unknown,
      }),
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('has its own id, also with the same words', async () => {
    const client = new QueryClient();
    await sentOrKept(client, MESSAGE, offline);
    await sentOrKept(client, MESSAGE, offline);

    const [first, second] = sentBodies();
    expect(first.id).not.toBe(second.id);
  });

  it('can be copied when the server holds it back', async () => {
    const queue = await keptOffline(MESSAGE);
    api.sendMessage.mockRejectedValue(failure(409));

    expect(await queue.flush()).toEqual([]);
    expect(added).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Your message was not sent',
        description:
          'Couldn’t send your message because the conversation changed.',
      }),
    );
    expect(added.mock.calls[0]).toMatchObject([
      { actionProps: { children: 'Copy message' } },
    ]);
  });

  it('gives a refusal of the first try to the page that sent it', async () => {
    api.sendMessage.mockRejectedValue(failure(409));

    await expect(
      sentOrKept(new QueryClient(), MESSAGE, offline),
    ).rejects.toMatchObject({ message: 'The task has moved on.' });
    expect(added).not.toHaveBeenCalled();
  });

  it('can be copied when the page that sent it is gone, until somebody else logs in', async () => {
    api.sendMessage.mockRejectedValue(failure(409));

    expect(
      await sentOrKept(new QueryClient(), MESSAGE, offline, {
        stillOpen: () => false,
        message: { body: 'Use the old key', files: [] },
      }),
    ).toBe('refused');
    expect(added.mock.calls[0]).toMatchObject([
      { actionProps: { children: 'Copy message' } },
    ]);

    ownQueryCache('bea');
    expect(closed).toHaveBeenCalledWith('toast_1');
  });

  it('can be copied when it must not be sent late and the page is gone', async () => {
    expect(
      await sentOrKept(new QueryClient(), null, offline, {
        stillOpen: () => false,
        message: { body: 'Stop, use the old key', files: [] },
      }),
    ).toBe('refused');
    expect(added.mock.calls[0]).toMatchObject([
      { actionProps: { children: 'Copy message' } },
    ]);
    expect(saved.size).toBe(0);
  });

  it('stays on the screen until the conversation is read again', async () => {
    const client = new QueryClient();
    const read = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce('before')
      .mockRejectedValueOnce(failure(null))
      .mockResolvedValue('after');
    const stop = new QueryObserver(client, {
      queryKey: ['run-notes', 'run_1'],
      queryFn: read,
      retry: false,
    }).subscribe(() => undefined);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());

    const queue = savedInboxWrites(client);
    expect(await sentOrKept(client, MESSAGE, offline)).toBe('confirmed');
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(queue.unconfirmed()).toHaveLength(1);

    await queue.flush();
    await vi.waitFor(() => expect(queue.unconfirmed()).toEqual([]));
    stop();
  });

  it('is refused at once when it must not be sent late', async () => {
    await expect(
      sentOrKept(new QueryClient(), null, offline),
    ).rejects.toMatchObject({ message: 'The task has moved on.' });
    expect(saved.size).toBe(0);
  });
});

describe('a read mark without a network', () => {
  it.each([
    ['is sent for what the person saw', 1],
    ['is dropped without a word when the chat has something new', 0],
  ])('%s', async (_name, calls) => {
    const entry = {
      kind: 'chat',
      id: 'chat_1',
      askedAt: 'a',
      progress: null,
      openProposals: 0,
    };
    const seen = JSON.stringify([calls === 1 ? 'a' : 'older', false, 0]);
    const queue = await keptOffline({ ...READ, seen });
    api.listInbox.mockResolvedValue({ data: { items: [entry], next: null } });

    await queue.flush();

    expect(api.markInboxChatRead).toHaveBeenCalledTimes(calls);
    expect(added).not.toHaveBeenCalled();
  });

  it('names the person in the first try too', async () => {
    const send = vi.fn<(sender: unknown) => Promise<void>>();

    expect(await sentOrKept(new QueryClient(), READ, send)).toBe('direct');
    expect(send).toHaveBeenCalledWith({ headers: { 'Spotlight-User': 'ada' } });
  });
});

describe('a message with a file', () => {
  const FILE = {
    id: 'file_1',
    name: 'shot.png',
    size: 3,
    contentType: 'image/png',
  };
  const WITH_FILE = { ...MESSAGE, attachments: ['file_1'], files: [FILE] };

  it('waits as a whole until the file can go up', async () => {
    const writes = savedInboxWrites(new QueryClient());
    upload.mockRejectedValueOnce(failure(null));

    await expect(writes.keep(WITH_FILE, { sentBefore: false })).resolves.toBe(
      'kept',
    );
    expect(api.sendMessage).not.toHaveBeenCalled();

    await writes.flush();
    expect(upload).toHaveBeenLastCalledWith('file_1');
    expect(api.sendMessage.mock.calls[0]?.[0].body).toMatchObject({
      attachments: ['file_1'],
    });
  });

  it('uploads the file also when the message is never sent late', async () => {
    const send = vi.fn(async () => {});

    await sentOrKept(new QueryClient(), null, send, {
      stillOpen: () => true,
      message: { body: 'Hold it', files: [FILE] },
    });

    expect(upload).toHaveBeenCalledWith('file_1');
    expect(send).toHaveBeenCalledOnce();
  });
});
