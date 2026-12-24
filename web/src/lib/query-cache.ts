import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { defaultShouldDehydrateQuery, type Query } from '@tanstack/react-query';
import type {
  PersistedClient,
  PersistedQuery,
  PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';
import { del, get, update } from 'idb-keyval';

import { createCacheMerge, isOwnedBy } from '@/lib/shared-cache';
import {
  createStoredJournals,
  indexedJournalStorage,
} from '@/lib/stored-journals';

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: { persist?: boolean };
  }
}

const CACHE_KEY = 'spotlight:query-cache';
const OWNER_KEY = 'spotlight:query-cache-owner';

export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// 2: drops caches that saved a proxy's error page as data (QA R5-26).
const QUERY_RESULT_SHAPE_VERSION = 2;

// Opening IndexedDB waits while another tab holds a connection that blocks it.
// Past this, the app starts with a fresh cache instead of a blank page.
const RESTORE_WAIT_MS = 3000;

const RESTORED_JOURNALS = 8;

const bustedBy = (apiShape: string) =>
  `${QUERY_RESULT_SHAPE_VERSION}-${apiShape}`;

export const storedJournals = createStoredJournals(indexedJournalStorage(), {
  buster: bustedBy(import.meta.env.VITE_API_SHAPE),
  maxAge: CACHE_MAX_AGE_MS,
});

const merged = createCacheMerge({
  owner: () => queryCacheOwner(),
  maxAge: CACHE_MAX_AGE_MS,
});

const cachePersister = createAsyncStoragePersister({
  key: CACHE_KEY,
  storage: {
    getItem: async (key) => (await get<string>(key)) ?? null,
    setItem: async (key, value) => {
      if (ownsSavedCache()) {
        await update<string>(key, (stored) => merged(value, stored));
      }
    },
    removeItem: async (key) => del(key),
  },
});

export const withJournals = (
  client: PersistedClient | undefined,
  journals: readonly PersistedQuery[],
): PersistedClient | undefined =>
  client && {
    ...client,
    clientState: {
      ...client.clientState,
      queries: [
        ...client.clientState.queries,
        ...journals.map(({ queryKey, queryHash, state }) => ({
          queryKey,
          queryHash,
          state,
          dehydratedAt: state.dataUpdatedAt,
          meta: { persist: false },
        })),
      ],
    },
  };

// A page taken for data (a proxy's error page, say) must not be saved or
// restored: it would break every load. Other answers, lists, objects and the
// odd flag or key, are kept.
const looksLikePage = (data: unknown): boolean =>
  typeof data === 'string' && data.trimStart().startsWith('<');

const isKeepable = (data: unknown): boolean =>
  data !== null && data !== undefined && !looksLikePage(data);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isKeptQuery = (query: unknown): boolean =>
  isRecord(query) &&
  Array.isArray(query.queryKey) &&
  isRecord(query.state) &&
  query.state.status === 'success' &&
  isKeepable(query.state.data);

export const isRestorable = (client: unknown): boolean => {
  const state = isRecord(client) ? client.clientState : undefined;
  return (
    isRecord(state) &&
    Array.isArray(state.queries) &&
    state.queries.every(isKeptQuery) &&
    (state.mutations === undefined || Array.isArray(state.mutations))
  );
};

const TIMED_OUT = Symbol('timed out');

const within = <T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof TIMED_OUT> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

// Restores the saved cache, or starts fresh: when the store does not answer in
// time, and when what it holds does not read back or has the wrong shape. A
// bad cache is removed, so it cannot break the next load as well.
export const restoreSafely = async (
  restore: () => Promise<PersistedClient | undefined>,
  discard: () => Promise<void>,
  waitMs = RESTORE_WAIT_MS,
): Promise<PersistedClient | undefined> => {
  const dropSaved = async () => {
    await within(
      discard().catch(() => undefined),
      waitMs,
    );
    return undefined;
  };

  let restored: PersistedClient | undefined | typeof TIMED_OUT;
  try {
    restored = await within(restore(), waitMs);
  } catch {
    return dropSaved();
  }

  if (restored === TIMED_OUT) {
    return undefined;
  }
  if (restored === undefined || isRestorable(restored)) {
    return restored;
  }
  return dropSaved();
};

const discardSavedCache = async () => {
  await Promise.all([cachePersister.removeClient(), storedJournals.forget()]);
};

const persister = {
  ...cachePersister,
  restoreClient: () =>
    restoreSafely(async () => {
      const [client, journals] = await Promise.all([
        cachePersister.restoreClient(),
        storedJournals.recent(RESTORED_JOURNALS),
      ]);
      return isOwnedBy(client, queryCacheOwner())
        ? withJournals(client, journals)
        : undefined;
    }, discardSavedCache),
};

const shouldPersistQuery = (query: Query): boolean =>
  query.meta?.persist !== false &&
  isKeepable(query.state.data) &&
  defaultShouldDehydrateQuery(query);

export const persistOptions = (
  apiShape: string,
): Omit<PersistQueryClientOptions, 'queryClient'> => ({
  persister,
  buster: bustedBy(apiShape),
  maxAge: CACHE_MAX_AGE_MS,
  dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
});

const storedOwner = (): string | null | undefined => {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return undefined;
  }
};

// Another tab can log in as another person, so each tab remembers whose data it holds.
let tabOwner: string | null = storedOwner() ?? null;
const ownerListeners = new Set<() => void>();

export const queryCacheOwner = (): string | null => tabOwner;

const ownsSavedCache = (): boolean => {
  const stored = storedOwner();

  return stored === undefined || stored === tabOwner;
};

export const onQueryCacheOwnerChange = (listener: () => void): (() => void) => {
  ownerListeners.add(listener);
  return () => {
    ownerListeners.delete(listener);
  };
};

const storeOwner = (userId: string) => {
  try {
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    return;
  }
};

const ownerChanged = () => {
  for (const listener of ownerListeners) {
    listener();
  }
};

export const ownQueryCache = (userId: string): void => {
  void storedJournals.forget();
  tabOwner = userId;
  storeOwner(userId);
  ownerChanged();
};

const forgetOwner = () => {
  tabOwner = null;
  try {
    localStorage.removeItem(OWNER_KEY);
  } catch {
    return;
  } finally {
    ownerChanged();
  }
};

export const forgetQueryCache = async (): Promise<void> => {
  forgetOwner();
  await within(
    discardSavedCache().catch(() => undefined),
    RESTORE_WAIT_MS,
  );
};
