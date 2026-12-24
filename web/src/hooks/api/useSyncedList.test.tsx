import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useSyncedList } from '@/hooks/api/useSyncedList';
import {
  inTextOrder,
  type ListPage,
  type SyncedList,
  syncedListKeys,
} from '@/lib/synced-list';

type Item = { readonly id: string };

const shown = (
  readPage: (before: string) => Promise<ListPage<Item>>,
  client = new QueryClient(),
) => {
  const list: SyncedList<Item> = {
    recordsKey: syncedListKeys.one('test', 'list'),
    idOf: (each) => each.id,
    inOrder: (a, b) => inTextOrder(a.id, b.id),
    readChanges: async () => ({
      whole: true,
      items: [{ id: 'a' }],
      removed: [],
      next: 'a',
      position: '1',
    }),
    readPage,
  };

  return renderHook(
    () =>
      useSyncedList({
        queryKey: ['test'],
        enabled: true,
        pollMs: 60_000,
        list,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
};

describe('useSyncedList', () => {
  it('shows an older page once the person asks for it', async () => {
    const { result } = shown(async () => ({
      items: [{ id: 'b' }],
      next: null,
    }));
    await waitFor(() => expect(result.current.data).toEqual([{ id: 'a' }]));
    expect(result.current.more.available).toBe(true);

    act(() => result.current.more.load());

    await waitFor(() =>
      expect(result.current.data).toEqual([{ id: 'a' }, { id: 'b' }]),
    );
    expect(result.current.more).toMatchObject({
      available: false,
      failed: false,
    });
  });

  it('says when an older page cannot be read, and reads it on the next try', async () => {
    const readPage = vi
      .fn<(before: string) => Promise<ListPage<Item>>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [{ id: 'b' }], next: null });
    const { result } = shown(readPage);
    await waitFor(() => expect(result.current.more.available).toBe(true));

    act(() => result.current.more.load());
    await waitFor(() => expect(result.current.more.failed).toBe(true));
    expect(result.current.data).toEqual([{ id: 'a' }]);

    act(() => result.current.more.load());
    await waitFor(() => expect(result.current.more.available).toBe(false));
    expect(result.current.more.failed).toBe(false);
  });
});
