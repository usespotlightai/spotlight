import type { Query, QueryClient } from '@tanstack/react-query';

import { CACHE_MAX_AGE_MS } from '@/lib/query-cache';
import { whenIdle } from '@/lib/when-idle';

const CACHE_MAX_CHARACTERS = 10_000_000;
const FIRST_LIMIT_AFTER_MS = 60_000;
const LIMIT_EVERY_MS = 60 * 60_000;

type Limits = {
  readonly maxAge?: number;
  readonly maxCharacters?: number;
  readonly now?: () => number;
};

const isIdle = (query: Query): boolean =>
  !query.isActive() && query.state.fetchStatus === 'idle';

const charactersOf = (query: Query): number =>
  query.meta?.persist === false || query.state.data === undefined
    ? 0
    : JSON.stringify(query.state.data).length;

// The whole cache is saved and restored at once, so what nobody looks at goes when it is old, and the
// oldest goes first when there is too much.
export const limitCache = (
  client: QueryClient,
  {
    maxAge = CACHE_MAX_AGE_MS,
    maxCharacters = CACHE_MAX_CHARACTERS,
    now = Date.now,
  }: Limits = {},
): void => {
  const cache = client.getQueryCache();
  const queries = cache
    .getAll()
    .toSorted((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  let left = maxCharacters;

  for (const query of queries.filter((each) => !isIdle(each))) {
    left -= charactersOf(query);
  }

  for (const query of queries.filter(isIdle)) {
    const characters = charactersOf(query);

    if (now() - query.state.dataUpdatedAt > maxAge || characters > left) {
      cache.remove(query);
    } else {
      left -= characters;
    }
  }
};

export const keepCacheLimited = (client: QueryClient): void => {
  const limit = () => {
    whenIdle(() => limitCache(client));
  };

  setTimeout(limit, FIRST_LIMIT_AFTER_MS);
  setInterval(limit, LIMIT_EVERY_MS);
};
