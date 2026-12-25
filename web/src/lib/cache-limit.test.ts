import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { limitCache } from '@/lib/cache-limit';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

const cacheWith = (
  ...queries: readonly (readonly [
    key: string,
    daysAgo: number,
    size?: number,
  ])[]
) => {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
  });

  for (const [key, daysAgo, size = 1] of queries) {
    client.setQueryData([key], 'x'.repeat(size), {
      updatedAt: NOW - daysAgo * DAY,
    });
  }

  return client;
};

const keysIn = (client: QueryClient) =>
  client
    .getQueryCache()
    .getAll()
    .map(({ queryKey }) => queryKey[0]);

const limits = { maxAge: 30 * DAY, maxCharacters: 1_000, now: () => NOW };

describe('limiting the cache', () => {
  it('keeps a page that was loaded weeks ago, and drops an older one', () => {
    const client = cacheWith(['inbox', 0], ['task', 29], ['run', 31]);

    limitCache(client, limits);

    expect(keysIn(client)).toEqual(['inbox', 'task']);
  });

  it('drops the oldest when there is too much', () => {
    const client = cacheWith(
      ['oldest', 3, 400],
      ['older', 2, 400],
      ['newest', 1, 400],
    );

    limitCache(client, limits);

    expect(keysIn(client)).toEqual(['older', 'newest']);
  });

  it('never drops what is on the screen', () => {
    const client = cacheWith(['shown', 40, 900], ['newest', 1, 400]);
    const leave = new QueryObserver(client, {
      queryKey: ['shown'],
      queryFn: () => '',
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => undefined);

    limitCache(client, limits);
    leave();

    expect(keysIn(client)).toEqual(['shown']);
  });
});
