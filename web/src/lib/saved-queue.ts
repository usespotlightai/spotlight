import type { QueryClient } from '@tanstack/react-query';
import { get, update } from 'idb-keyval';

import { isLive, watchLive } from '@/lib/live';
import { onQueryCacheOwnerChange, queryCacheOwner } from '@/lib/query-cache';
import { failureMessage, sentRequestOf } from '@/lib/request-failure';
import type {
  SavedWrite,
  WriteChannel,
  WriteNews,
  WriteStorage,
} from '@/lib/write-queue';

const SAVED_WRITES = /^spotlight:[a-z]+-writes:/;

export const isSavedWrites = (key: IDBValidKey): boolean =>
  typeof key === 'string' && SAVED_WRITES.test(key);

const STORED_WITHIN_MS = 3_000;
const TURN_WITHIN_MS = 45_000;
const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 60_000;

export const ANSWER_WITHIN_MS = 20_000;

export const retryAfterMs = (failures: number): number =>
  Math.min(FIRST_RETRY_MS * 2 ** failures, LAST_RETRY_MS);

export const sentBy = (
  owner: string | null,
): { headers?: Record<string, string> } =>
  owner === null ? {} : { headers: { 'Spotlight-User': owner } };

export const within = async <T>(
  work: Promise<T>,
  ms = STORED_WITHIN_MS,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('The browser storage did not answer.')),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

// Once the browser storage fails, this tab keeps the writes in memory for as long as it is open.
export const savedInBrowser = <Write extends { readonly id: string }>({
  key,
  lasting,
  tab,
}: {
  readonly key: string;
  readonly lasting: boolean;
  readonly tab: string;
}): WriteStorage<Write> => {
  type Saved = readonly SavedWrite<Write>[];

  let stored = lasting;
  let held: Saved = [];

  const keepInMemory = () => {
    stored = false;
    held = held.filter((each) => each.tab === tab);
  };

  // What this tab stored before the failure must not be sent again by another tab.
  const dropFinished = () => {
    const left = new Set(held.map((each) => each.write.id));

    void update<Saved>(key, (saved = []) =>
      saved.filter((each) => each.tab !== tab || left.has(each.write.id)),
    ).catch(() => undefined);
  };

  return {
    list: async () => {
      if (stored) {
        try {
          held = (await within(get<Saved>(key))) ?? [];
        } catch {
          keepInMemory();
        }
      }

      return held;
    },
    change: async (changed) => {
      if (stored) {
        let tooLate = false;

        try {
          await within(
            update<Saved>(key, (saved = []) => {
              if (tooLate) {
                return saved;
              }

              const next = changed(saved);
              held = next;
              return next;
            }),
          );
          return;
        } catch {
          tooLate = true;
          keepInMemory();
        }
      }

      held = changed(held);

      if (lasting) {
        dropFinished();
      }
    },
  };
};

// A failure holds its request, which cannot go to another tab.
const tellable = <Write, Answer>(
  news: WriteNews<Write, Answer>,
): WriteNews<Write, Answer> =>
  news.type === 'refused'
    ? { ...news, reason: new Error(failureMessage(news.reason)) }
    : news;

export const betweenTabs = <Write, Answer>(
  name: string,
): WriteChannel<Write, Answer> => {
  if (typeof BroadcastChannel === 'undefined') {
    return { tell: () => undefined, listen: () => () => undefined };
  }

  const channel = new BroadcastChannel(name);

  return {
    tell: (news) => channel.postMessage(tellable(news)),
    listen: (heard) => {
      const listener = (event: MessageEvent<WriteNews<Write, Answer>>) =>
        heard(event.data);

      channel.addEventListener('message', listener);
      return () => channel.removeEventListener('message', listener);
    },
  };
};

export const inOneTab = (name: string) => {
  let turn: Promise<void> = Promise.resolve();

  return async (work: () => Promise<void>): Promise<void> => {
    if ('locks' in navigator) {
      await navigator.locks.request(
        name,
        { signal: AbortSignal.timeout(TURN_WITHIN_MS) },
        work,
      );
      return;
    }

    const mine = turn.then(work);
    turn = mine.catch(() => undefined);
    await mine;
  };
};

export const statusOf = (error: unknown): number | null | undefined =>
  sentRequestOf(error)?.status;

const NOT_NOW: ReadonlySet<number> = new Set([
  401, 408, 425, 429, 502, 503, 504,
]);

// With a 2xx status the server did the work, but its answer could not be read. The next try finds that out.
export const unreachable = (error: unknown): boolean => {
  const status = statusOf(error);

  return (
    status === null ||
    (status !== undefined &&
      (NOT_NOW.has(status) || (status >= 200 && status < 300)))
  );
};

// The upload address can have expired, or the upload stalled. A new try gets a new address.
export const isStorageRefusal = (error: unknown): boolean =>
  sentRequestOf(error)?.method === 'PUT' && !unreachable(error);

export const whenReachable = (again: () => void): (() => void) => {
  const silence = watchLive(() => {
    if (isLive()) {
      again();
    }
  });

  window.addEventListener('online', again);

  return () => {
    silence();
    window.removeEventListener('online', again);
  };
};

export const whenAny =
  (...sources: readonly ((again: () => void) => () => void)[]) =>
  (again: () => void): (() => void) => {
    const stops = sources.map((each) => each(again));

    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  };

export const perOwner = <Queue>(
  create: (queryClient: QueryClient, owner: string | null) => Queue,
): ((queryClient: QueryClient) => Queue) => {
  const byClient = new WeakMap<QueryClient, { readonly queue: Queue }>();

  return (queryClient) => {
    const existing = byClient.get(queryClient);

    if (existing) {
      return existing.queue;
    }

    const queue = create(queryClient, queryCacheOwner());
    byClient.set(queryClient, { queue });

    const silence = onQueryCacheOwnerChange(() => {
      byClient.delete(queryClient);
      silence();
    });

    return queue;
  };
};
