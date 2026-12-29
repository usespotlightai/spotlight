import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  type AheadPage,
  createLoadAhead,
  readAhead,
  readKept,
} from '@/lib/load-ahead';
import { withSentRequest } from '@/lib/request-failure';

const refusedWith = (status: number | null): Error => {
  const error = new Error('refused');

  withSentRequest(
    error,
    status === null ? undefined : new Response(null, { status }),
    new Request('http://localhost/api/x'),
  );

  return error;
};

const setUp = () => {
  const client = new QueryClient();
  const failing = new Map<string, unknown>();
  const asked: string[] = [];
  const pageOf = (id: string, version = '1'): AheadPage => ({
    id,
    version,
    mainKey: ['page', id],
    load: async () => {
      asked.push(`${id}@${version}`);
      if (failing.has(id)) {
        throw failing.get(id);
      }
      client.setQueryData(['page', id], version);
    },
  });

  return {
    client,
    failing,
    asked,
    pageOf,
    load: createLoadAhead(client, 'inbox'),
  };
};

const never = () => false;

describe('loading pages ahead', () => {
  it('loads each page once, and again only when its version changes', async () => {
    const { load, asked, pageOf } = setUp();

    await load([pageOf('a'), pageOf('b')], never);
    await load([pageOf('a'), pageOf('b', '2')], never);

    expect(asked).toEqual(['a@1', 'b@1', 'b@2']);
  });

  it('loads a page again when its data is gone', async () => {
    const { client, load, asked, pageOf } = setUp();

    await load([pageOf('a')], never);
    client.removeQueries({ queryKey: ['page', 'a'] });
    await load([pageOf('a')], never);

    expect(asked).toEqual(['a@1', 'a@1']);
  });

  it('goes on after a page that the server refuses, and does not ask for it again', async () => {
    const { load, asked, pageOf, failing } = setUp();
    failing.set('a', refusedWith(404));

    await load([pageOf('a'), pageOf('b')], never);
    await load([pageOf('a'), pageOf('b')], never);

    expect(asked).toEqual(['a@1', 'b@1']);
  });

  it.each([null, 429, 502, 503])(
    'stops the round when the server cannot answer (%s), and continues there next time',
    async (status) => {
      const { load, asked, pageOf, failing } = setUp();
      failing.set('a', refusedWith(status));

      await load([pageOf('a'), pageOf('b')], never);
      expect(asked).toEqual(['a@1']);

      failing.clear();
      await load([pageOf('a'), pageOf('b')], never);
      expect(asked).toEqual(['a@1', 'a@1', 'b@1']);
    },
  );

  it('tells whether every page was loaded or refused', async () => {
    const { failing, load, pageOf } = setUp();
    const pages = [pageOf('a'), pageOf('b')];

    failing.set('a', refusedWith(null));
    await expect(load(pages, never)).resolves.toBe(false);

    failing.set('a', refusedWith(404));
    await expect(load(pages, never)).resolves.toBe(true);
    await expect(load([pageOf('c')], () => true)).resolves.toBe(false);
  });

  it('stops when it is told to', async () => {
    const { load, asked, pageOf } = setUp();
    let stopped = false;
    const first = pageOf('a');

    await load(
      [
        {
          ...first,
          load: async () => {
            await first.load();
            stopped = true;
          },
        },
        pageOf('b'),
      ],
      () => stopped,
    );

    expect(asked).toEqual(['a@1']);
  });
});

describe('a query read ahead', () => {
  const queryKey = ['page', 'a'];
  const read = (client: QueryClient, queryFn: () => Promise<string>) =>
    readAhead(client, {
      queryKey,
      read: () => client.query({ queryKey, queryFn, staleTime: 0 }),
    });

  it('shows its data at once and counts as stale, so the page asks again when it opens', async () => {
    const client = new QueryClient();

    await read(client, async () => 'first');

    expect(client.getQueryState(queryKey)).toMatchObject({
      data: 'first',
      isInvalidated: true,
    });
  });

  it('keeps the data it had when the server does not answer', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'saved');

    await expect(
      read(client, () => Promise.reject(new Error('down'))),
    ).rejects.toThrow('down');

    expect(client.getQueryState(queryKey)).toMatchObject({
      status: 'success',
      data: 'saved',
    });
  });

  it('leaves no failed query behind for a page that opens later', async () => {
    const client = new QueryClient();

    await expect(
      read(client, () => Promise.reject(new Error('down'))),
    ).rejects.toThrow('down');

    expect(client.getQueryState(queryKey)).toBeUndefined();
  });

  it('does not ask for what a page on the screen already keeps fresh', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'on the screen');
    const stop = new QueryObserver(client, {
      queryKey,
      queryFn: async () => 'on the screen',
      staleTime: Infinity,
    }).subscribe(() => undefined);
    const queryFn = vi.fn(async () => 'again');

    await expect(read(client, queryFn)).resolves.toBe('on the screen');
    expect(queryFn).not.toHaveBeenCalled();
    stop();
  });

  it('gives nothing of one person back after the cache was reset for the next', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'of Ada');
    const reading = read(client, () => new Promise(() => undefined));

    await client.resetQueries();

    await expect(reading).rejects.toBeDefined();
    expect(client.getQueryData(queryKey)).toBeUndefined();
  });

  it('counts a cancelled read as not loaded', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'old');
    const reading = read(client, () => new Promise(() => undefined));

    await client.cancelQueries({ queryKey });

    await expect(reading).rejects.toBeDefined();
    expect(client.getQueryData(queryKey)).toBe('old');
  });

  it('keeps what was written while a read failed', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'before');
    let fail = () => {};
    const reading = read(
      client,
      () =>
        new Promise((_, reject) => {
          fail = () => reject(new Error('down'));
        }),
    );

    client.setQueryData(queryKey, 'written');
    fail();

    await expect(reading).rejects.toThrow('down');
    expect(client.getQueryData(queryKey)).toBe('written');
  });

  it('forgets what the person may no longer see', async () => {
    const client = new QueryClient();
    client.setQueryData(queryKey, 'secret');

    await expect(
      read(client, () => Promise.reject(refusedWith(403))),
    ).rejects.toBeDefined();
    expect(client.getQueryData(queryKey)).toBeUndefined();
  });
});

describe('a list read in the background', () => {
  it('stays stale when a change is announced during the read', async () => {
    const client = new QueryClient();
    const queryKey = ['list'];
    let answer = (_: string) => {};
    const reading = readKept(client, {
      queryKey,
      read: () =>
        client.query({
          queryKey,
          queryFn: () =>
            new Promise<string>((resolve) => {
              answer = resolve;
            }),
        }),
    });

    await client.invalidateQueries({ queryKey });
    answer('from before the change');
    await reading;

    expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  });
});
