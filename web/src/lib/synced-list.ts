import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { sentRequestOf } from '@/lib/request-failure';

// Names and pictures of people change without a notice, so a whole list is read again after this time.
export const WHOLE_LIST_AFTER_MS = 10 * 60_000;

export type ListPage<Item> = {
  readonly items: readonly Item[];
  readonly next: string | null;
};

export type ListChanges<Item> = ListPage<Item> & {
  readonly whole: boolean;
  readonly removed: readonly string[];
  readonly position: string;
};

export type ListRecords<Item> = {
  readonly position: string;
  readonly wholeAt: number;
  readonly next: string | null;
  readonly byId: Readonly<Record<string, Item>>;
};

type Options = { readonly signal: AbortSignal };

export type SyncedList<Item> = {
  readonly recordsKey: QueryKey;
  readonly idOf: (item: Item) => string;
  readonly inOrder: (a: Item, b: Item) => number;
  readonly readChanges: (
    since: string | undefined,
    options: Options,
  ) => Promise<ListChanges<Item>>;
  readonly readPage?: (
    before: string,
    options: Options,
  ) => Promise<ListPage<Item>>;
};

export const syncedListKeys = {
  all: ['synced-lists'] as const,
  one: (name: string, of: string) => ['synced-lists', name, of] as const,
};

export const inTextOrder = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

export const positionToRead = (
  held: ListRecords<unknown> | undefined,
  now: number,
): string | undefined =>
  held !== undefined && Math.abs(now - held.wholeAt) < WHOLE_LIST_AFTER_MS
    ? held.position
    : undefined;

export const itemsOf = <Item>(
  list: Pick<SyncedList<Item>, 'inOrder'>,
  records: ListRecords<Item>,
): Item[] => Object.values(records.byId).sort(list.inOrder);

const keyed = <Item>(
  list: Pick<SyncedList<Item>, 'idOf'>,
  items: readonly Item[],
) => items.map((each) => [list.idOf(each), each] as const);

export const withChanges = <Item>(
  list: Pick<SyncedList<Item>, 'idOf' | 'inOrder'>,
  held: ListRecords<Item> | undefined,
  changes: ListChanges<Item>,
  now: number,
): ListRecords<Item> => {
  if (changes.whole || held === undefined) {
    return {
      position: changes.position,
      wholeAt: now,
      next: changes.next,
      byId: Object.fromEntries(keyed(list, changes.items)),
    };
  }

  const removed = new Set(changes.removed);
  const oldest = held.next === null ? undefined : itemsOf(list, held).at(-1);
  // An item older than the pages read so far comes with its own page.
  const belongs = (item: Item) =>
    oldest === undefined ||
    held.byId[list.idOf(item)] !== undefined ||
    list.inOrder(item, oldest) < 0;

  return {
    position: changes.position,
    wholeAt: held.wholeAt,
    next: held.next,
    byId: Object.fromEntries([
      ...Object.entries(held.byId).filter(([id]) => !removed.has(id)),
      ...keyed(list, changes.items.filter(belongs)),
    ]),
  };
};

const withPage = <Item>(
  list: Pick<SyncedList<Item>, 'idOf'>,
  held: ListRecords<Item>,
  page: ListPage<Item>,
): ListRecords<Item> => ({
  ...held,
  next: page.next,
  byId: { ...Object.fromEntries(keyed(list, page.items)), ...held.byId },
});

const NO_ACCESS: ReadonlySet<number | null> = new Set([403, 404]);

// Reads from the records as they are now, and again when another read moved them meanwhile.
const recorded = async <Item>(
  queryClient: QueryClient,
  { recordsKey }: SyncedList<Item>,
  signal: AbortSignal,
  read: (
    held: ListRecords<Item> | undefined,
  ) => Promise<ListRecords<Item> | undefined>,
): Promise<ListRecords<Item> | undefined> => {
  for (;;) {
    const held = queryClient.getQueryData<ListRecords<Item>>(recordsKey);
    const records = await read(held);

    signal.throwIfAborted();

    if (queryClient.getQueryData(recordsKey) === held) {
      queryClient.setQueryData<ListRecords<Item>>(recordsKey, records);

      return records;
    }
  }
};

export const readOlder = async <Item>(
  queryClient: QueryClient,
  list: SyncedList<Item>,
  signal: AbortSignal,
): Promise<ListRecords<Item> | undefined> =>
  recorded(queryClient, list, signal, async (held) =>
    held === undefined || held.next === null || list.readPage === undefined
      ? held
      : withPage(list, held, await list.readPage(held.next, { signal })),
  );

export const readSynced = async <Item>(
  queryClient: QueryClient,
  list: SyncedList<Item>,
  signal: AbortSignal,
): Promise<Item[]> => {
  const { recordsKey, readChanges, readPage } = list;

  try {
    const records = await recorded(queryClient, list, signal, async (held) => {
      const askedAt = Date.now();
      let read = withChanges(
        list,
        held,
        await readChanges(positionToRead(held, askedAt), { signal }),
        askedAt,
      );
      const shown = held === undefined ? 0 : Object.keys(held.byId).length;

      while (
        read.wholeAt === askedAt &&
        read.next !== null &&
        readPage !== undefined &&
        Object.keys(read.byId).length < shown
      ) {
        read = withPage(list, read, await readPage(read.next, { signal }));
      }

      return read;
    });

    return records === undefined ? [] : itemsOf(list, records);
  } catch (error) {
    if (NO_ACCESS.has(sentRequestOf(error)?.status ?? null)) {
      queryClient.removeQueries({ queryKey: recordsKey });
    }

    throw error;
  }
};
