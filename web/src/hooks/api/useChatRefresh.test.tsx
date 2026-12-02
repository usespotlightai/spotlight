import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';

import { useChatRefresh } from '@/hooks/api/useChatRefresh';
import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { journalKeys } from '@/hooks/api/useRunJournals';
import type { Chat } from '@/lib/chat';
import { partial } from '@/test/partial';

const opened: string[] = [];
const streams: Stream[] = [];

class Stream {
  onmessage: (() => void) | null = null;

  constructor(url: string) {
    opened.push(url);
    streams.push(this);
  }

  close() {}
}

let client = new QueryClient();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe('a bump while the chat’s run is live', () => {
  beforeEach(() => {
    streams.length = 0;
    client = new QueryClient();
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes the journal of the live run and the chat only', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const chat = partial<Chat>({
      runId: 'run_1',
      progress: 'in-progress',
      messages: [],
    });

    renderHook(() => useChatRefresh('chat_1', chat), { wrapper });
    invalidated.mockClear();
    act(() => streams[0]?.onmessage?.());

    expect(
      invalidated.mock.calls.map(([filters]) => filters?.queryKey),
    ).toEqual([journalKeys.ofRun('run_1'), chatKeys.one('chat_1')]);
  });
});

describe('the stream of a run that is stopping', () => {
  beforeEach(() => {
    opened.length = 0;
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stays open in a chat while its run has not ended', () => {
    const chat = partial<Chat>({
      runId: 'run_1',
      progress: null,
      messages: [],
    });

    renderHook(() => useChatRefresh('chat_1', chat), { wrapper });

    expect(opened).toEqual(['/api/runs/run_1/stream']);
  });
});

describe('what a chat changes elsewhere', () => {
  beforeEach(() => {
    client = new QueryClient();
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const chatWith = (messages: number) =>
    partial<Chat>({
      runId: 'run_1',
      progress: null,
      messages: Array.from({ length: messages }, () =>
        partial<Chat['messages'][number]>({}),
      ),
    });

  const inboxRefreshes = (
    invalidated: MockInstance<QueryClient['invalidateQueries']>,
  ) =>
    invalidated.mock.calls.filter(
      ([filters]) =>
        JSON.stringify(filters?.queryKey) === JSON.stringify(inboxKeys.all),
    ).length;

  it('is not refreshed when the chat opens and loads (QA R6-48)', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = renderHook(
      ({ chat }: { chat?: Chat }) => useChatRefresh('chat_1', chat),
      { wrapper, initialProps: {} },
    );

    rerender({ chat: chatWith(2) });

    expect(inboxRefreshes(invalidated)).toBe(0);
  });

  it('is refreshed when a loaded chat gets a message', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = renderHook(
      ({ chat }: { chat?: Chat }) => useChatRefresh('chat_1', chat),
      { wrapper, initialProps: { chat: chatWith(2) } },
    );

    rerender({ chat: chatWith(3) });

    expect(inboxRefreshes(invalidated)).toBe(1);
    expect(
      invalidated.mock.calls.map(([filters]) => filters?.queryKey),
    ).toContainEqual(journalKeys.runsOfChat('chat_1'));
  });

  it('is not refreshed when another chat opens in its place', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = renderHook(
      ({ id, chat }: { id: string; chat?: Chat }) => useChatRefresh(id, chat),
      { wrapper, initialProps: { id: 'chat_1', chat: chatWith(2) } },
    );

    rerender({ id: 'chat_2', chat: chatWith(5) });

    expect(inboxRefreshes(invalidated)).toBe(0);
  });
});
