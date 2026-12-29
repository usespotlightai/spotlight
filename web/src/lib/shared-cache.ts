import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { isRecord } from '@/lib/record';

type OwnedClient = PersistedClient & { readonly owner?: string | null };

type Settings = {
  readonly owner: () => string | null;
  readonly maxAge: number;
};

const isClient = (value: unknown): value is OwnedClient =>
  isRecord(value) &&
  typeof value.timestamp === 'number' &&
  isRecord(value.clientState) &&
  Array.isArray(value.clientState.queries);

const clientIn = (text: string | undefined): OwnedClient | undefined => {
  const read: unknown = text === undefined ? undefined : JSON.parse(text);

  return isClient(read) ? read : undefined;
};

export const isOwnedBy = (
  client: PersistedClient | undefined,
  owner: string | null,
): boolean => {
  const saved: OwnedClient | undefined = client;

  return saved?.owner === owner;
};

type LoadedAt = ReadonlyMap<string, number>;

const loadedAtIn = (client: OwnedClient): LoadedAt =>
  new Map(
    client.clientState.queries.map((each) => [
      each.queryHash,
      each.state.dataUpdatedAt,
    ]),
  );

// Every open tab saves to the same place, so a save keeps what only the other tabs have loaded.
export const createCacheMerge = ({ owner, maxAge }: Settings) => {
  let before: LoadedAt = new Map();

  return (client: string, stored: string | undefined): string => {
    const own = clientIn(client);

    if (own === undefined) {
      return client;
    }

    const mine: OwnedClient = { ...own, owner: owner() };
    const now = loadedAtIn(mine);
    const dropped = before;

    before = now;

    const saved = clientIn(stored);

    if (saved?.buster !== mine.buster || saved.owner !== mine.owner) {
      return JSON.stringify(mine);
    }

    const theirs = saved.clientState.queries.filter(
      ({ queryHash, state: { dataUpdatedAt } }) =>
        dataUpdatedAt > mine.timestamp - maxAge &&
        dataUpdatedAt > (now.get(queryHash) ?? dropped.get(queryHash) ?? 0),
    );
    const newer = new Set(theirs.map((each) => each.queryHash));

    return JSON.stringify({
      ...mine,
      clientState: {
        ...mine.clientState,
        queries: [
          ...mine.clientState.queries.filter(
            (each) => !newer.has(each.queryHash),
          ),
          ...theirs,
        ],
      },
    });
  };
};
