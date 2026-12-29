import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runNotesKeys } from '@/hooks/api/useRunNotes';
import {
  useMessagesInFlight,
  useSendMessage,
  useSendTaskMessage,
  useTriedToStartRun,
} from '@/hooks/api/useSendMessage';
import { ownQueryCache } from '@/lib/query-cache';
import { withSentRequest } from '@/lib/request-failure';

const sendMessage = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('idb-keyval', async (importOriginal) => {
  const saved = new Map<string, unknown>();

  return {
    ...(await importOriginal<typeof import('idb-keyval')>()),
    get: async (key: string) => saved.get(key),
    update: async (key: string, changed: (value: unknown) => unknown) => {
      saved.set(key, changed(saved.get(key)));
    },
  };
});

vi.mock('@/lib/api', () => ({
  sendMessage: (...args: unknown[]) => sendMessage(...args),
  sendTaskMessage: (...args: unknown[]) => sendMessage(...args),
}));

const setUp = (runIds: readonly string[]) => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  return renderHook(
    () => ({ send: useSendMessage(), inFlight: useMessagesInFlight(runIds) }),
    { wrapper },
  ).result;
};

const message = {
  teamId: 'team_1',
  runId: 'run_2',
  body: 'try again',
  attachments: [],
  files: [],
  startsWork: true,
};

describe('useMessagesInFlight', () => {
  beforeEach(() => {
    sendMessage.mockReset();
    localStorage.clear();
  });

  it('holds a message while the server has not taken it yet', async () => {
    sendMessage.mockReturnValue(new Promise(() => {}));
    const result = setUp(['run_1', 'run_2']);

    act(() => result.current.send.mutate(message));
    const anyTime: unknown = expect.any(Number);

    await waitFor(() =>
      expect(result.current.inFlight).toEqual([
        { ...message, sentAt: anyTime },
      ]),
    );
  });

  it('holds the files of a message with the message', async () => {
    sendMessage.mockReturnValue(new Promise(() => {}));
    const result = setUp(['run_2']);
    const files = [
      { id: 'att_1', name: 'log.txt', contentType: 'text/plain', size: 12 },
    ];

    act(() => result.current.send.mutate({ ...message, files }));

    await waitFor(() =>
      expect(result.current.inFlight[0]?.files).toEqual(files),
    );
  });

  it('keeps a message the server took, and does not wait for the notes to load again', async () => {
    sendMessage.mockResolvedValue({});
    let loads = 0;
    let finish: () => void = () => {};
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({
        notes: useQuery({
          queryKey: [...runNotesKeys.all, 'run_2'],
          queryFn: () => {
            loads += 1;

            return loads === 1
              ? null
              : new Promise<null>((resolve) => {
                  finish = () => resolve(null);
                });
          },
        }),
        send: useSendMessage(),
        inFlight: useMessagesInFlight(['run_2']),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.notes.isSuccess).toBe(true));

    act(() => result.current.send.mutate(message));

    await waitFor(() => expect(result.current.send.isSuccess).toBe(true));
    expect(result.current.notes.isFetching).toBe(true);
    expect(result.current.inFlight).toHaveLength(1);
    act(() => finish());
  });

  it('lets go of a message that the server refused', async () => {
    sendMessage.mockRejectedValue(new Error('refused'));
    const result = setUp(['run_2']);

    act(() => result.current.send.mutate(message));

    await waitFor(() => expect(result.current.send.isError).toBe(true));
    expect(result.current.inFlight).toEqual([]);
  });

  it('does not keep a message that stops the run for later', async () => {
    ownQueryCache('ada');
    sendMessage.mockRejectedValue(
      withSentRequest({}, undefined, new Request('http://localhost/api/runs')),
    );
    const client = new QueryClient();
    client.setQueryData(runNotesKeys.forRun('run_2'), {
      notes: [],
      folded: [],
    });
    const { result } = renderHook(() => useSendMessage(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    act(() => result.current.mutate({ ...message, stopsWork: true }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it('keeps a message to a task without a run, shows it, and does not say that the agent was tried', async () => {
    ownQueryCache('ada');
    sendMessage.mockRejectedValue(
      withSentRequest({}, undefined, new Request('http://localhost/api/tasks')),
    );
    const client = new QueryClient();
    client.setQueryData(runNotesKeys.forRun('run_1'), {
      notes: [],
      folded: [],
    });
    const { result } = renderHook(
      () => ({
        send: useSendTaskMessage(),
        inFlight: useMessagesInFlight(['run_2']),
        tried: useTriedToStartRun('task_1'),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );

    act(() =>
      result.current.send.mutate({
        ...message,
        shownRunId: 'run_1',
        taskId: 'task_1',
        stationId: 'station_1',
      }),
    );

    await waitFor(() => expect(result.current.send.data).toBe('kept'));
    expect(result.current.inFlight).toMatchObject([{ body: 'try again' }]);
    expect(result.current.tried).toBe(false);
  });

  it('leaves out the messages to other runs', async () => {
    sendMessage.mockReturnValue(new Promise(() => {}));
    const result = setUp(['run_1']);

    act(() => result.current.send.mutate(message));

    await waitFor(() => expect(result.current.send.isPending).toBe(true));
    expect(result.current.inFlight).toEqual([]);
  });
});
