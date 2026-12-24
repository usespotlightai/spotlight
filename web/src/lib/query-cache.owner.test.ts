import { QueryClient } from '@tanstack/react-query';
import { persistQueryClientSave } from '@tanstack/react-query-persist-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ownQueryCache, persistOptions } from '@/lib/query-cache';

const saved = vi.hoisted(() => new Map<string, unknown>());

vi.mock('idb-keyval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('idb-keyval')>()),
  get: async (key: string) => saved.get(key),
  update: async (key: string, changed: (value: unknown) => unknown) => {
    saved.set(key, changed(saved.get(key)));
  },
}));
vi.mock('@/lib/stored-journals', () => ({
  indexedJournalStorage: () => undefined,
  createStoredJournals: () => ({
    recent: async () => [],
    forget: async () => undefined,
  }),
}));

const { persister } = persistOptions('api');

const save = async () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['inbox'], ['item']);
  await persistQueryClientSave({ queryClient, persister });
};

const loggedInElsewhere = (userId: string) =>
  localStorage.setItem('spotlight:query-cache-owner', userId);

beforeEach(() => {
  saved.clear();
  localStorage.clear();
  ownQueryCache('ada');
});

describe('the saved cache of a browser that two people use', () => {
  it('comes back for the person who saved it only', async () => {
    await save();
    expect(await persister.restoreClient()).toBeDefined();

    ownQueryCache('bea');
    expect(await persister.restoreClient()).toBeUndefined();
  });

  it('is not saved by a tab whose person has logged out in another tab', async () => {
    loggedInElsewhere('bea');
    await save();

    expect(saved.size).toBe(0);
  });
});
