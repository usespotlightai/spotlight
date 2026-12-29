import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import {
  inTextOrder,
  itemsOf,
  type ListRecords,
  positionToRead,
  readOlder,
  readSynced,
  type SyncedList,
  syncedListKeys,
  WHOLE_LIST_AFTER_MS,
  withChanges,
} from '@/lib/synced-list';

type Item = { readonly id: string; readonly at: number };

const PAGE = 3;

const newestFirst = (a: Item, b: Item) =>
  b.at - a.at || inTextOrder(b.id, a.id);

const numbers = (seed: number) => {
  let state = seed;

  return (below: number): number => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
};

const serverOf = () => {
  const items = new Map<string, Item>();
  const log: string[] = [];
  let clock = 0;

  const listed = () => [...items.values()].sort(newestFirst);
  const pageAfter = (before: string | null) => {
    const older = listed().filter(
      (each) => before === null || each.at < Number(before),
    );
    const page = older.slice(0, PAGE);

    return {
      items: page,
      next: older.length > PAGE ? String(page[PAGE - 1].at) : null,
    };
  };

  const list: SyncedList<Item> = {
    recordsKey: syncedListKeys.one('test', 'list'),
    idOf: (each) => each.id,
    inOrder: newestFirst,
    readChanges: async (since) => {
      const position = String(log.length);

      if (since === undefined) {
        return { whole: true, removed: [], position, ...pageAfter(null) };
      }

      const touched = [...new Set(log.slice(Number(since)))];

      return {
        whole: false,
        items: touched.flatMap((id) => items.get(id) ?? []),
        removed: touched.filter((id) => !items.has(id)),
        next: null,
        position,
      };
    },
    readPage: async (before) => pageAfter(before),
  };

  return {
    list,
    listed,
    touch: (id: string) => {
      clock += 1;
      items.set(id, { id, at: clock });
      log.push(id);
    },
    remove: (id: string) => {
      items.delete(id);
      log.push(id);
    },
  };
};

const signal = () => new AbortController().signal;

const recordsIn = (client: QueryClient, list: SyncedList<Item>) =>
  client.getQueryData<ListRecords<Item>>(list.recordsKey);

const NOTHING = {
  whole: false,
  items: [],
  removed: [],
  next: null,
  position: '7',
};

describe('a synced list', () => {
  it('always holds the newest items of the server, with no gap, whatever happens between the reads', async () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const next = numbers(seed);
      const server = serverOf();
      const client = new QueryClient();

      for (let step = 0; step < 30; step += 1) {
        const id = `item ${next(12)}`;

        switch (next(5)) {
          case 0:
          case 1:
            server.touch(id);
            break;
          case 2:
            server.remove(id);
            break;
          case 3:
            await readOlder(client, server.list, signal());
            break;
          default:
            await readSynced(client, server.list, signal());
        }
      }

      const shown = await readSynced(client, server.list, signal());

      expect(shown).toEqual(server.listed().slice(0, shown.length));

      while (recordsIn(client, server.list)?.next !== null) {
        await readOlder(client, server.list, signal());
      }

      const records = recordsIn(client, server.list);
      expect(records && itemsOf(server.list, records)).toEqual(server.listed());
    }
  });

  it('reads as many pages as it showed when it reads the whole list again', async () => {
    const server = serverOf();
    const client = new QueryClient();

    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      server.touch(id);
    }

    await readSynced(client, server.list, signal());
    const older = await readOlder(client, server.list, signal());
    client.setQueryData(server.list.recordsKey, { ...older, wholeAt: 0 });

    expect(await readSynced(client, server.list, signal())).toHaveLength(6);
  });

  it('asks for the whole list without records, and when the last one is too old', () => {
    const { list } = serverOf();
    const held = withChanges(list, undefined, NOTHING, 1_000);
    const changed = withChanges(list, held, NOTHING, 2_000);

    expect(positionToRead(undefined, 1_000)).toBeUndefined();
    expect(positionToRead(changed, 2_000)).toBe('7');
    expect(
      positionToRead(changed, 1_000 + WHOLE_LIST_AFTER_MS),
    ).toBeUndefined();
  });
});
