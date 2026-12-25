import {
  CancelledError,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';

import { sentRequestOf } from '@/lib/request-failure';

export type AheadPage = {
  readonly id: string;
  readonly version: string;
  readonly mainKey: QueryKey;
  readonly load: () => Promise<void>;
};

type Versions = Readonly<Record<string, string>>;

type AheadQuery<Data> = {
  readonly queryKey: QueryKey;
  readonly read: () => Promise<Data>;
};

const REFUSED: ReadonlySet<number | null> = new Set([
  400, 403, 404, 410, 422, 500,
]);
const NO_ACCESS: ReadonlySet<number | null> = new Set([403, 404]);

const answerOf = (error: unknown): number | null =>
  sentRequestOf(error)?.status ?? null;

export const isRefused = (error: unknown): boolean =>
  REFUSED.has(answerOf(error));

// Reads a query that no page shows. After a failed read the query keeps the data it holds now, and a
// page that opens later loads instead of showing the failure. A change announced during the read still counts.
export const readKept = async <Data>(
  client: QueryClient,
  { queryKey, read }: AheadQuery<Data>,
): Promise<Data> => {
  const cache = client.getQueryCache();
  const find = () => cache.find({ queryKey, exact: true });

  try {
    const announced = new Set<string>();
    const stop = cache.subscribe((event) => {
      if (
        event.type === 'updated' &&
        event.action.type === 'invalidate' &&
        event.query === find()
      ) {
        announced.add(event.query.queryHash);
      }
    });
    const data = await read().finally(stop);

    if (announced.size > 0) {
      await client.invalidateQueries({
        queryKey,
        exact: true,
        refetchType: 'none',
      });
    }

    return data;
  } catch (error) {
    const failed = find();

    if (
      failed !== undefined &&
      !failed.isActive() &&
      !(error instanceof CancelledError)
    ) {
      if (failed.state.data === undefined || NO_ACCESS.has(answerOf(error))) {
        cache.remove(failed);
      } else {
        failed.setState({
          status: 'success',
          error: null,
          fetchStatus: 'idle',
          isInvalidated: true,
        });
      }
    }

    throw error;
  }
};

// Reads what a page will show. When the page opens it shows this at once, and still asks for a newer answer.
export const readAhead = async <Data>(
  client: QueryClient,
  { queryKey, read }: AheadQuery<Data>,
): Promise<Data> => {
  const held = client.getQueryCache().find<Data>({ queryKey, exact: true });

  if (held?.isActive() === true && held.state.data !== undefined) {
    return held.state.data;
  }

  const answers = held?.state.dataUpdateCount ?? 0;
  const data = await readKept(client, { queryKey, read });
  const now = client.getQueryState(queryKey)?.dataUpdateCount ?? 0;

  // A cancelled read answers with the data from before it.
  if (now <= answers) {
    throw new CancelledError();
  }

  await client.invalidateQueries({
    queryKey,
    exact: true,
    refetchType: 'none',
  });

  return data;
};

// Resolves to whether every page was loaded or refused.
export type LoadAhead = (
  pages: readonly AheadPage[],
  stopped: () => boolean,
) => Promise<boolean>;

export const createLoadAhead = (client: QueryClient, of: string): LoadAhead => {
  const loadedKey = ['loaded-ahead', of];
  const refused = new Set<string>();
  const versions = () => client.getQueryData<Versions>(loadedKey) ?? {};

  const isLoaded = ({ id, version, mainKey }: AheadPage): boolean =>
    refused.has(`${id} ${version}`) ||
    (versions()[id] === version && client.getQueryData(mainKey) !== undefined);

  // Resolves to whether the round goes on.
  const loaded = async (
    page: AheadPage,
    stopped: () => boolean,
  ): Promise<boolean> => {
    if (isLoaded(page)) {
      return true;
    }

    try {
      await page.load();
    } catch (error) {
      if (isRefused(error)) {
        refused.add(`${page.id} ${page.version}`);
        return true;
      }

      return false;
    }

    if (stopped()) {
      return false;
    }

    client.setQueryData<Versions>(loadedKey, {
      ...versions(),
      [page.id]: page.version,
    });

    return true;
  };

  return async (pages, stopped) => {
    const wanted = new Set(pages.map((page) => page.id));
    const kept = Object.entries(versions()).filter(([id]) => wanted.has(id));

    if (kept.length < Object.keys(versions()).length) {
      client.setQueryData<Versions>(loadedKey, Object.fromEntries(kept));
    }

    const loadFrom = async (at: number): Promise<boolean> => {
      const page = pages.at(at);

      if (page === undefined) {
        return true;
      }

      return !stopped() && (await loaded(page, stopped)) && loadFrom(at + 1);
    };

    return loadFrom(0);
  };
};
