import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  type JournalSource,
  keepJournals,
  useRunJournals,
} from '@/hooks/api/useRunJournals';
import type { RunJournal } from '@/lib/inbox';
import { storedJournals } from '@/lib/query-cache';
import { partial } from '@/test/partial';

const journalOf = (runId: string): RunJournal =>
  partial<RunJournal>({ runId, attempt: 1 });

const sourceOf = (journal: (runId: string) => Promise<RunJournal[]>) =>
  ({
    runsKey: ['journal-runs', 'task', 'task_1'],
    enabled: true,
    runs: async () =>
      ['run_1', 'run_2', 'run_3'].map((runId, at) => ({
        runId,
        createdAt: new Date(Date.UTC(2026, 10, 1, at)).toISOString(),
        stepCount: 1,
        messageCount: 0,
      })),
    journal,
  }) satisfies JournalSource;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);

describe('the journals of a task', () => {
  it('loads the newest run and the runs asked for up front, and no other', async () => {
    const journal = vi.fn(async (runId: string) => [journalOf(runId)]);
    const { result } = renderHook(
      () => useRunJournals(sourceOf(journal), ['run_1']),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(result.current.data?.map((each) => each.runId)).toEqual([
      'run_1',
      'run_3',
    ]);
    expect(journal.mock.calls.map(([runId]) => runId).sort()).toEqual([
      'run_1',
      'run_3',
    ]);
  });

  it('loads an earlier run once the reader reaches it', async () => {
    const journal = vi.fn(async (runId: string) => [journalOf(runId)]);
    const { result } = renderHook(() => useRunJournals(sourceOf(journal), []), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    act(() => result.current.demand.want(['run_2']));

    await waitFor(() =>
      expect(result.current.data?.map((each) => each.runId)).toEqual([
        'run_2',
        'run_3',
      ]),
    );
    expect(journal).not.toHaveBeenCalledWith('run_1');
  });

  it('says when a journal shown after the first ones could not be loaded', async () => {
    const journal = vi.fn(async (runId: string) => {
      if (runId === 'run_2') {
        throw new Error('unreachable');
      }
      return [journalOf(runId)];
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(() => useRunJournals(sourceOf(journal), []), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.someLost).toBe(false);
    act(() => result.current.demand.want(['run_2']));

    await waitFor(() => expect(result.current.someLost).toBe(true));
    expect(result.current.data?.map((each) => each.runId)).toEqual(['run_3']);
  });
});

describe('the journals of a task without a network', () => {
  it('counts one that was never saved as lost, and does not wait for it', async () => {
    onlineManager.setOnline(false);

    try {
      const journal = vi.fn(async (runId: string) => [journalOf(runId)]);
      const { result } = renderHook(
        () => useRunJournals(sourceOf(journal), []),
        { wrapper },
      );

      await waitFor(() => expect(result.current.isPending).toBe(false));
      expect(result.current.data).toBeUndefined();
      expect(result.current.errorUpdateCount).toBeGreaterThan(0);
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe('keeping the journals of a page that nobody has open', () => {
  const stopped = () => false;
  const setUp = () => {
    const keep = vi.spyOn(storedJournals, 'keep').mockResolvedValue();
    const journal = vi.fn(async (runId: string) => [journalOf(runId)]);
    let stepCount = 1;
    const source: JournalSource = {
      ...sourceOf(journal),
      runs: async () => [
        {
          runId: 'run_1',
          createdAt: '2026-12-24T00:00:00.000Z',
          stepCount,
          messageCount: 0,
        },
      ],
    };

    return {
      client: new QueryClient(),
      keep,
      journal,
      source,
      grow: () => {
        stepCount += 1;
      },
    };
  };

  it('reads a journal from the server again only once it has grown', async () => {
    const { client, keep, journal, source, grow } = setUp();

    await keepJournals(client, source, [], { stopped });
    await keepJournals(client, source, [], { stopped });
    expect(journal).toHaveBeenCalledTimes(1);

    grow();
    await keepJournals(client, source, [], { stopped });
    expect(journal).toHaveBeenCalledTimes(2);
    expect(keep).toHaveBeenCalledTimes(2);
  });

  it('fails when a journal cannot be read, so its page does not count as loaded', async () => {
    const { client, journal, source } = setUp();
    journal.mockRejectedValueOnce(new Error('down'));

    await expect(keepJournals(client, source, [], { stopped })).rejects.toThrow(
      'down',
    );

    await keepJournals(client, source, [], { stopped });
    expect(journal).toHaveBeenCalledTimes(2);
  });

  it('saves nothing after it was told to stop', async () => {
    const { client, keep, source } = setUp();

    keep.mockClear();
    await keepJournals(client, source, [], { stopped: () => true });

    expect(keep).not.toHaveBeenCalled();
  });
});
