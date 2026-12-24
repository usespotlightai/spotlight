import {
  dehydrate,
  hydrate,
  QueryClient,
  useQuery,
} from '@tanstack/react-query';
import {
  type PersistedClient,
  PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  forgetQueryCache,
  isRestorable,
  ownQueryCache,
  persistOptions,
  queryCacheOwner,
  restoreSafely,
  withJournals,
} from '@/lib/query-cache';

const persisted = (queryClient: QueryClient) =>
  dehydrate(queryClient, persistOptions('api').dehydrateOptions).queries.map(
    ({ queryKey }) => queryKey,
  );

beforeEach(() => localStorage.clear());

describe('persistOptions', () => {
  it('keeps successful queries', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['inbox'], ['item']);

    expect(persisted(queryClient)).toEqual([['inbox']]);
  });

  it('leaves out queries marked not to persist', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['inbox'], ['item']);
    await queryClient.query({
      queryKey: ['auth', 'device', 'ABCD'],
      queryFn: () => 'pending',
      meta: { persist: false },
    });

    expect(persisted(queryClient)).toEqual([['inbox']]);
  });

  it('leaves out failed queries', async () => {
    const queryClient = new QueryClient();
    await queryClient
      .query({
        queryKey: ['inbox'],
        queryFn: () => Promise.reject(new Error('down')),
        retry: false,
      })
      .catch(() => undefined);

    expect(persisted(queryClient)).toEqual([]);
  });

  it('leaves out an error page taken for data, and keeps flags and keys', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['inbox'], ['item']);
    queryClient.setQueryData(['workspaces'], '<html>502 Bad Gateway</html>');
    queryClient.setQueryData(['editor', 'connected'], false);
    queryClient.setQueryData(['push-key'], 'ssh-ed25519 AAAA');

    expect(persisted(queryClient)).toEqual([
      ['inbox'],
      ['editor', 'connected'],
      ['push-key'],
    ]);
  });

  it('leaves out queries that found nothing, such as a signed-out session', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['inbox'], ['item']);
    queryClient.setQueryData(['auth', 'session'], null);

    expect(persisted(queryClient)).toEqual([['inbox']]);
  });

  it('keeps a cache across builds of the same API', () => {
    expect(persistOptions('api_1').buster).toBe(persistOptions('api_1').buster);
  });

  it('drops a cache saved against another API', () => {
    expect(persistOptions('api_2').buster).not.toBe(
      persistOptions('api_1').buster,
    );
  });
});

describe('forgetQueryCache', () => {
  it('forgets the owner, also when the saved cache cannot be removed', async () => {
    ownQueryCache('user_1');

    await forgetQueryCache();

    expect(queryCacheOwner()).toBeNull();
  });
});

describe('queryCacheOwner', () => {
  it('stays the person of this tab when another tab logs in as somebody else', () => {
    ownQueryCache('user_1');
    localStorage.setItem('spotlight:query-cache-owner', 'user_2');

    expect(queryCacheOwner()).toBe('user_1');
  });
});

describe('withJournals', () => {
  const journal = () => {
    const stored = new QueryClient();
    stored.setQueryData(['journal', 'run_1'], ['step'], { updatedAt: 1_000 });
    const [query] = dehydrate(stored).queries;
    return { ...query, buster: 'api' };
  };

  it('restores stored journals with the cache, and keeps them out of the next save', () => {
    const cached = new QueryClient();
    cached.setQueryData(['inbox'], ['item']);
    const client = withJournals(
      { buster: 'api', timestamp: 1, clientState: dehydrate(cached) },
      [journal()],
    );

    const restored = new QueryClient();
    hydrate(restored, client?.clientState ?? {});

    expect(restored.getQueryData(['journal', 'run_1'])).toEqual(['step']);
    expect(restored.getQueryState(['journal', 'run_1'])?.dataUpdatedAt).toBe(
      1_000,
    );
    expect(persisted(restored)).toEqual([['inbox']]);
  });

  it('restores no journals when there is no saved cache', () => {
    expect(withJournals(undefined, [journal()])).toBeUndefined();
  });
});

const savedWith = (data: Record<string, unknown>): PersistedClient => {
  const earlier = new QueryClient();
  for (const [key, value] of Object.entries(data)) {
    earlier.setQueryData([key], value);
  }
  return {
    buster: 'api',
    timestamp: Date.now(),
    clientState: dehydrate(earlier, {
      shouldDehydrateQuery: () => true,
    }),
  };
};

// What a control-plane restart left behind in QA (R5-26): the proxy's page,
// saved as the workspace list.
const poisoned = () =>
  savedWith({
    inbox: ['item'],
    workspaces: '<html><body>502 Bad Gateway</body></html>',
  });

describe('restoreSafely', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('restores a well-formed cache', async () => {
    const saved = savedWith({ workspaces: [{ id: 'ws_1' }] });
    const discard = vi.fn(async () => undefined);

    await expect(restoreSafely(async () => saved, discard)).resolves.toBe(
      saved,
    );
    expect(discard).not.toHaveBeenCalled();
  });

  it('starts fresh from a poisoned cache, and removes it so the next load is fine too', async () => {
    const discard = vi.fn(async () => undefined);

    await expect(
      restoreSafely(async () => poisoned(), discard),
    ).resolves.toBeUndefined();
    expect(discard).toHaveBeenCalledOnce();
  });

  it('starts fresh from a cache that does not read back', async () => {
    const discard = vi.fn(async () => undefined);

    await expect(
      restoreSafely(() => Promise.reject(new SyntaxError('bad JSON')), discard),
    ).resolves.toBeUndefined();
    expect(discard).toHaveBeenCalledOnce();
  });

  it('starts fresh when another tab blocks IndexedDB, instead of waiting for ever', async () => {
    vi.useFakeTimers();
    const discard = vi.fn(async () => undefined);
    const blocked = () => new Promise<never>(() => undefined);

    const restoring = restoreSafely(blocked, discard, 3000);
    await vi.advanceTimersByTimeAsync(3000);

    await expect(restoring).resolves.toBeUndefined();
    expect(discard).not.toHaveBeenCalled();
  });

  it('starts fresh even when removing the poisoned cache is blocked too', async () => {
    vi.useFakeTimers();
    const blocked = () => new Promise<never>(() => undefined);

    const restoring = restoreSafely(async () => poisoned(), blocked, 3000);
    await vi.advanceTimersByTimeAsync(3000);

    await expect(restoring).resolves.toBeUndefined();
  });
});

describe('isRestorable', () => {
  it('refuses a cache without queries', () => {
    expect(isRestorable({ buster: 'api', timestamp: 1, clientState: {} })).toBe(
      false,
    );
  });
});

describe('reloading a page over a poisoned cache', () => {
  function Workspaces() {
    const { data } = useQuery({
      queryKey: ['workspaces'],
      queryFn: async () => [{ id: 'ws_1', name: 'Acme' }],
    });
    return (
      <ul>
        {data?.map((workspace) => (
          <li key={workspace.id}>{workspace.name}</li>
        ))}
      </ul>
    );
  }

  it('loads fresh data instead of crashing on the saved page', async () => {
    const removeClient = vi.fn(async () => undefined);

    render(
      <PersistQueryClientProvider
        client={new QueryClient()}
        persistOptions={{
          buster: 'api',
          persister: {
            persistClient: async () => undefined,
            restoreClient: () =>
              restoreSafely(async () => poisoned(), removeClient),
            removeClient,
          },
        }}
      >
        <Workspaces />
      </PersistQueryClientProvider>,
    );

    expect(await screen.findByText('Acme')).toBeInTheDocument();
    expect(removeClient).toHaveBeenCalled();
  });
});
