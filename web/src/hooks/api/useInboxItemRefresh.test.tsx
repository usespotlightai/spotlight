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

import { inboxKeys } from '@/hooks/api/useInbox';
import { useInboxItemRefresh } from '@/hooks/api/useInboxItemRefresh';
import { journalKeys } from '@/hooks/api/useRunJournals';
import type { InboxItem } from '@/lib/inbox';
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

describe('a bump while the run is live', () => {
  beforeEach(() => {
    streams.length = 0;
    client = new QueryClient();
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes the journal of the live run and the item as it was opened, not the whole task', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const item = partial<InboxItem>({
      id: 'task_1',
      taskId: 'task_1',
      runId: 'run_1',
      progress: 'in-progress',
    });

    renderHook(() => useInboxItemRefresh('acme', 'task_1:2', item), {
      wrapper,
    });
    invalidated.mockClear();
    act(() => streams[0]?.onmessage?.());

    expect(
      invalidated.mock.calls.map(([filters]) => filters?.queryKey),
    ).toEqual([journalKeys.ofRun('run_1'), inboxKeys.item('acme', 'task_1:2')]);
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

  it('stays open in the inbox while its run has not ended', () => {
    const item = partial<InboxItem>({
      taskId: 'task_1',
      runId: 'run_1',
      progress: null,
    });

    renderHook(() => useInboxItemRefresh('acme', 'task_1', item), {
      wrapper,
    });

    expect(opened).toEqual(['/api/runs/run_1/stream']);
  });
});

describe('the journal of the item shown', () => {
  beforeEach(() => {
    client = new QueryClient();
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const itemWith = (runId: string | null, progress: InboxItem['progress']) =>
    partial<InboxItem>({ id: 'task_1', taskId: 'task_1', runId, progress });

  type Props = { itemId: string; item?: InboxItem };

  const journalRefreshes = (
    invalidated: MockInstance<QueryClient['invalidateQueries']>,
  ) =>
    invalidated.mock.calls
      .map(([filters]) => filters?.queryKey)
      .filter(
        (key) =>
          JSON.stringify(key) !==
          JSON.stringify(inboxKeys.item('acme', 'task_1:2')),
      );

  it('is not fetched again when the item loads (QA R6-48)', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = renderHook<void, Props>(
      ({ itemId, item }: Props) => useInboxItemRefresh('acme', itemId, item),
      { wrapper, initialProps: { itemId: 'task_1:2' } },
    );

    rerender({ itemId: 'task_1:2', item: itemWith('run_1', 'in-progress') });

    expect(journalRefreshes(invalidated)).toEqual([]);
  });

  it('is fetched again when the run of the item shown ends', () => {
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const { rerender } = renderHook(
      ({ itemId, item }: Props) => useInboxItemRefresh('acme', itemId, item),
      {
        wrapper,
        initialProps: {
          itemId: 'task_1:2',
          item: itemWith('run_1', 'in-progress'),
        },
      },
    );

    rerender({ itemId: 'task_1:2', item: itemWith(null, null) });

    expect(journalRefreshes(invalidated)).toEqual([
      journalKeys.ofRun('run_1'),
      journalKeys.runsOfTask('task_1'),
    ]);
  });
});
