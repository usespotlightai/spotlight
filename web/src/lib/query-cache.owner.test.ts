import { QueryClient } from '@tanstack/react-query';
import { persistQueryClientSave } from '@tanstack/react-query-persist-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { completeShape, keepCompleteShape } from '@/lib/complete-shape';
import {
  DATA_SHAPE,
  forgetQueryCache,
  ownQueryCache,
  persistOptions,
  savedDataIsComplete,
} from '@/lib/query-cache';

const saved = vi.hoisted(() => new Map<string, unknown>());
const failing = vi.hoisted(() => ({ now: false }));

vi.mock('idb-keyval', async (importOriginal) => ({
  ...(await importOriginal<typeof import('idb-keyval')>()),
  get: async (key: string) => saved.get(key),
  keys: async () => [...saved.keys()],
  delMany: async (keys: string[]) => {
    for (const key of keys) {
      saved.delete(key);
    }
  },
  update: async (key: string, changed: (value: unknown) => unknown) => {
    if (failing.now) {
      throw new Error('quota');
    }
    saved.set(key, changed(saved.get(key)));
  },
}));
vi.mock('@/lib/stored-journals', () => ({
  indexedJournalStorage: () => undefined,
  createStoredJournals: () => ({
    recent: async () => [],
    forget: async () => undefined,
    forgetOtherShapes: async () => undefined,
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

const saveInTurn = async () => {
  const saving = save();
  await vi.advanceTimersByTimeAsync(1_000);
  await saving;
};

const complete = async () => {
  const completing = savedDataIsComplete();
  await vi.advanceTimersByTimeAsync(5_000);
  await completing;
};

const BEFORE = 'spotlight:query-cache:2-before';

describe('the saved cache of a version with another API', () => {
  let now = Date.now();

  beforeEach(() => {
    now += 60_000;
    vi.useFakeTimers({ now });
  });
  afterEach(() => vi.useRealTimers());

  it('stays until this version has loaded its own data', async () => {
    ownQueryCache('cleo');
    keepCompleteShape('2-before');
    saved.set(BEFORE, 'saved before');
    saved.set('spotlight:task-writes', 'not sent yet');

    await saveInTurn();
    expect(saved.get(BEFORE)).toBe('saved before');

    await complete();
    expect(saved.has(BEFORE)).toBe(false);
    expect(saved.get('spotlight:task-writes')).toBe('not sent yet');
    expect(completeShape()).toBe(DATA_SHAPE);
    expect(await persister.restoreClient()).toBeDefined();
  });

  it('stays when the data of this version could not be stored', async () => {
    ownQueryCache('eve');
    keepCompleteShape('2-before');
    saved.set(BEFORE, 'saved before');
    failing.now = true;

    await saveInTurn();
    await complete();
    expect(saved.get(BEFORE)).toBe('saved before');
    expect(completeShape()).toBe('2-before');

    failing.now = false;
    await saveInTurn();
    await complete();
    expect(saved.has(BEFORE)).toBe(false);
  });

  it('is not dropped again by a tab that finished earlier', async () => {
    ownQueryCache('dana');
    await saveInTurn();
    await complete();

    keepCompleteShape('2-newer');
    saved.set('spotlight:query-cache:2-newer', 'saved by a newer version');
    await complete();

    expect(saved.has('spotlight:query-cache:2-newer')).toBe(true);
    expect(completeShape()).toBe('2-newer');
  });

  it('goes with the rest when the person logs out', async () => {
    saved.set(BEFORE, 'saved before');
    keepCompleteShape('2-before');

    await forgetQueryCache();

    expect(saved.size).toBe(0);
    expect(completeShape()).toBeNull();
  });
});
