import { QueryClient, type QueryKey } from '@tanstack/react-query';
import {
  type AsyncStorage,
  experimental_createQueryPersister,
  type PersistedQuery,
} from '@tanstack/react-query-persist-client';
import {
  clear,
  createStore,
  del,
  entries,
  get,
  getMany,
  set,
} from 'idb-keyval';

export interface JournalStorage extends AsyncStorage<PersistedQuery> {
  removeItem: (key: string) => Promise<void>;
  // Saves a journal that nobody has read yet, so it does not count among the newest.
  setUnread: (key: string, value: PersistedQuery) => Promise<void>;
  saved: () => Promise<(readonly [key: string, at: number])[]>;
  newest: (count: number, prefix: string) => Promise<PersistedQuery[]>;
  clear: () => Promise<void>;
}

interface StoredJournalOptions {
  readonly buster: string;
  readonly maxAge: number;
  readonly maxCount?: number;
  readonly now?: () => number;
}

export const indexedJournalStorage = (
  now: () => number = Date.now,
): JournalStorage => {
  const journals = createStore('spotlight-journals', 'journals');
  const savedAt = createStore('spotlight-journals-saved-at', 'saved-at');
  const readAt = createStore('spotlight-journals-read-at', 'read-at');

  return {
    getItem: (key) => get<PersistedQuery>(key, journals),
    setItem: async (key, value) => {
      await set(key, value, journals);
      await set(key, now(), savedAt);
      await set(key, now(), readAt);
    },
    setUnread: async (key, value) => {
      await set(key, value, journals);
      await set(key, now(), savedAt);
    },
    removeItem: async (key) => {
      await Promise.all([
        del(key, journals),
        del(key, savedAt),
        del(key, readAt),
      ]);
    },
    saved: () => entries<string, number>(savedAt),
    newest: async (count, prefix) => {
      const keys = (await entries<string, number>(readAt))
        .filter(([key]) => key.startsWith(prefix))
        .toSorted(([, a], [, b]) => b - a)
        .slice(0, count)
        .map(([key]) => key);
      const queries = await getMany<PersistedQuery | undefined>(keys, journals);
      return queries.filter((query) => query !== undefined);
    },
    clear: async () => {
      await Promise.all([clear(journals), clear(savedAt), clear(readAt)]);
    },
  };
};

const failSafe = (storage: JournalStorage): JournalStorage => ({
  getItem: async (key) => {
    try {
      return await storage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: async (key, value) => {
    try {
      await storage.setItem(key, value);
    } catch {
      return;
    }
  },
  setUnread: async (key, value) => {
    try {
      await storage.setUnread(key, value);
    } catch {
      return;
    }
  },
  removeItem: async (key) => {
    try {
      await storage.removeItem(key);
    } catch {
      return;
    }
  },
  saved: async () => {
    try {
      return await storage.saved();
    } catch {
      return [];
    }
  },
  newest: async (count, prefix) => {
    try {
      return await storage.newest(count, prefix);
    } catch {
      return [];
    }
  },
  clear: async () => {
    try {
      await storage.clear();
    } catch {
      return;
    }
  },
});

const cloneable = (query: PersistedQuery): PersistedQuery => ({
  ...query,
  state: { ...query.state, error: null, fetchFailureReason: null },
});

export type StoredJournals = {
  readonly persister: ReturnType<
    typeof experimental_createQueryPersister<PersistedQuery>
  >['persisterFn'];
  readonly keep: (queryKey: QueryKey, data: unknown) => Promise<void>;
  readonly recent: (count: number) => Promise<PersistedQuery[]>;
  readonly prune: () => Promise<void>;
  readonly forgetOtherShapes: () => Promise<void>;
  readonly forget: () => Promise<void>;
};

const JOURNALS_SAVED = 300;

export const createStoredJournals = (
  storage: JournalStorage,
  {
    buster,
    maxAge,
    maxCount = JOURNALS_SAVED,
    now = Date.now,
  }: StoredJournalOptions,
): StoredJournals => {
  const safe = failSafe(storage);
  const prefix = `journal-${buster}`;
  const remove = async (keys: readonly string[]) => {
    await Promise.all(keys.map((key) => safe.removeItem(key)));
  };
  const persisterOver = (over: AsyncStorage<PersistedQuery>) =>
    experimental_createQueryPersister<PersistedQuery>({
      storage: over,
      buster,
      maxAge,
      serialize: cloneable,
      deserialize: (query) => query,
      prefix,
    });
  const { persisterFn } = persisterOver(safe);
  const unread = persisterOver({ ...safe, setItem: safe.setUnread });

  return {
    persister: persisterFn,
    keep: async (queryKey, data) => {
      const holder = new QueryClient();

      holder.setQueryData(queryKey, data);
      await unread.persistQueryByKey(queryKey, holder);
      holder.clear();
    },
    recent: async (count: number): Promise<PersistedQuery[]> =>
      (await safe.newest(count, prefix)).filter(
        (query) => now() - query.state.dataUpdatedAt <= maxAge,
      ),
    prune: async (): Promise<void> => {
      const saved = await safe.saved();
      const old = saved.filter(([, at]) => now() - at > maxAge);
      const tooMany = saved
        .filter(([key]) => key.startsWith(prefix))
        .toSorted(([, a], [, b]) => b - a)
        .slice(maxCount);

      await remove([...old, ...tooMany].map(([key]) => key));
    },
    forgetOtherShapes: async (): Promise<void> => {
      await remove(
        (await safe.saved())
          .map(([key]) => key)
          .filter((key) => !key.startsWith(prefix)),
      );
    },
    forget: (): Promise<void> => safe.clear(),
  };
};
