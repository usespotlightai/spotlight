import {
  type QueryClient,
  type QueryKey,
  type QueryPersister,
  type UseQueryResult,
  useQueries,
  useQuery,
} from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import type { JournalledRun, RunJournal } from '@/lib/inbox';
import type { JournalDemand } from '@/lib/journal-demand';
import { readAhead } from '@/lib/load-ahead';
import { nonEmpty } from '@/lib/non-empty';
import { CACHE_MAX_AGE_MS, storedJournals } from '@/lib/query-cache';

export const journalKeys = {
  runsOfTask: (taskId?: string) =>
    ['journal-runs', 'task', taskId ?? null] as const,
  runsOfChat: (chatId?: string) =>
    ['journal-runs', 'chat', chatId ?? null] as const,
  ofRun: (runId?: string | null) => ['journal', runId ?? null] as const,
};

export type JournalSource = {
  readonly runsKey: QueryKey;
  readonly enabled: boolean;
  readonly runs: () => Promise<JournalledRun[]>;
  readonly journal: (runId: string) => Promise<RunJournal[]>;
};

export type RunJournals = {
  readonly data: RunJournal[] | undefined;
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly errorUpdateCount: number;
  readonly someLost: boolean;
  readonly refetch: () => void;
  readonly demand: JournalDemand;
};

type Shown = { readonly runId: string; readonly eager: boolean };

const shownOf = (
  runs: readonly JournalledRun[],
  eager: ReadonlySet<string>,
  wanted: ReadonlySet<string>,
  newestFirst: number,
): Shown[] => {
  const newest = new Set(runs.slice(-newestFirst).map((run) => run.runId));
  const indexed = runs.flatMap(({ runId }) => {
    const first = newest.has(runId) || eager.has(runId);
    return first || wanted.has(runId) ? [{ runId, eager: first }] : [];
  });
  const unindexed = [...eager]
    .filter((runId) => !runs.some((run) => run.runId === runId))
    .map((runId) => ({ runId, eager: true }));

  return [...indexed, ...unindexed];
};

const NONE: readonly JournalledRun[] = [];

const journalQuery = (
  source: JournalSource,
  runId: string,
  first: boolean,
) => ({
  queryKey: journalKeys.ofRun(runId),
  queryFn: () => source.journal(runId),
  gcTime: CACHE_MAX_AGE_MS,
  // Offline, the first try still reads the stored journal.
  networkMode: 'offlineFirst' as const,
  meta: { persist: false },
  persister: storedJournals.persister,
  ...(first ? {} : { staleTime: Number.POSITIVE_INFINITY }),
});

export const prefetchJournals = async (
  client: QueryClient,
  source: JournalSource,
  eagerIds: readonly (string | null | undefined)[],
  newestFirst = 1,
): Promise<void> => {
  if (!source.enabled) {
    return;
  }

  const runs =
    client.getQueryData<JournalledRun[]>(source.runsKey) ??
    (await client
      .query({ queryKey: source.runsKey, queryFn: source.runs })
      .catch(() => undefined));
  const eager = new Set(eagerIds.filter((id): id is string => Boolean(id)));

  await Promise.all(
    shownOf(runs ?? NONE, eager, new Set(), newestFirst).map(({ runId }) =>
      client
        .query({
          ...journalQuery(source, runId, true),
          // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- tsc needs it: query() takes the general persister shape, useQuery's is narrower
          persister: storedJournals.persister as QueryPersister<
            RunJournal[],
            ReturnType<typeof journalKeys.ofRun>
          >,
          staleTime: Number.POSITIVE_INFINITY,
        })
        .catch(() => undefined),
    ),
  );
};

type JournalsKept = Readonly<
  Record<string, readonly [size: string, at: number]>
>;

const JOURNALS_KEPT_KEY = ['loaded-ahead', 'journals'] as const;
const KEEP_AGAIN_AFTER_MS = CACHE_MAX_AGE_MS / 2;

const keepJournal = async (
  client: QueryClient,
  source: JournalSource,
  runId: string,
  run: JournalledRun | undefined,
  stopped: () => boolean,
): Promise<void> => {
  const size = `${run?.stepCount}/${run?.messageCount}`;
  const now = Date.now();
  const kept = Object.fromEntries(
    Object.entries(
      client.getQueryData<JournalsKept>(JOURNALS_KEPT_KEY) ?? {},
    ).filter(([, [, at]]) => now - at < KEEP_AGAIN_AFTER_MS),
  );
  const queryKey = journalKeys.ofRun(runId);
  const held = client.getQueryCache().find({ queryKey, exact: true });

  if (
    held?.isActive() === true ||
    (run !== undefined &&
      new Map(Object.entries(kept)).get(runId)?.[0] === size)
  ) {
    return;
  }

  const journal = await source.journal(runId);

  if (stopped()) {
    return;
  }

  if (client.getQueryData(queryKey) !== undefined) {
    client.setQueryData(queryKey, journal);
    await client.invalidateQueries({
      queryKey,
      exact: true,
      refetchType: 'none',
    });
  }

  await storedJournals.keep(queryKey, journal);
  client.setQueryData<JournalsKept>(JOURNALS_KEPT_KEY, {
    ...kept,
    [runId]: [size, now],
  });
};

// Saves the journals that a page shows first, for a page that nobody has open. They go to the store and
// not to memory, which holds the journals of the pages that a person opened.
export const keepJournals = async (
  client: QueryClient,
  source: JournalSource,
  eagerIds: readonly (string | null | undefined)[],
  {
    newestFirst = 1,
    stopped,
  }: { newestFirst?: number; stopped: () => boolean },
): Promise<void> => {
  const runs = await readAhead(client, {
    queryKey: source.runsKey,
    read: () =>
      client.query({
        queryKey: source.runsKey,
        queryFn: source.runs,
        staleTime: 0,
      }),
  });
  const eager = new Set(eagerIds.filter(nonEmpty));
  const runById = new Map(runs.map((run) => [run.runId, run]));
  const shown = shownOf(runs, eager, new Set(), newestFirst);

  const keepFrom = async (at: number): Promise<void> => {
    const runId = shown.at(at)?.runId;

    if (runId !== undefined && !stopped()) {
      await keepJournal(client, source, runId, runById.get(runId), stopped);
      await keepFrom(at + 1);
    }
  };

  await keepFrom(0);
};

// Without a network, a journal that was never saved counts as one that could not be loaded.
const failuresOf = (query: UseQueryResult): number =>
  query.errorUpdateCount + (query.isPaused && query.data === undefined ? 1 : 0);

const settled = (query: UseQueryResult): boolean =>
  !query.isPending || failuresOf(query) > 0;

export function useRunJournals(
  source: JournalSource,
  eagerIds: readonly (string | null | undefined)[],
  newestFirst = 1,
): RunJournals {
  const runs = useQuery({
    queryKey: source.runsKey,
    enabled: source.enabled,
    queryFn: source.runs,
  });
  const [wanted, setWanted] = useState<ReadonlySet<string>>(() => new Set());
  const eagerKey = eagerIds.filter(Boolean).join(' ');
  const eager = useMemo(
    () => new Set(eagerKey ? eagerKey.split(' ') : []),
    [eagerKey],
  );
  const known = runs.data ?? NONE;
  const shown = source.enabled
    ? shownOf(known, eager, wanted, newestFirst)
    : [];

  const journals = useQueries({
    queries: shown.map(({ runId, eager: first }) =>
      journalQuery(source, runId, first),
    ),
  });

  const want = useCallback((runIds: readonly string[]) => {
    setWanted((was) =>
      runIds.every((runId) => was.has(runId))
        ? was
        : new Set([...was, ...runIds]),
    );
  }, []);

  const demand = useMemo(() => ({ runs: known, want }), [known, want]);
  const firstOnes = journals.filter((_, at) => shown[at]?.eager);
  const lostOne = (query: UseQueryResult): boolean =>
    query.data === undefined && failuresOf(query) > 0;
  const lost = firstOnes.some(lostOne);

  return {
    data:
      runs.data && !lost
        ? journals.flatMap((query) => query.data ?? [])
        : undefined,
    isPending: !settled(runs) || !firstOnes.every(settled),
    isFetching: runs.isFetching || journals.some((query) => query.isFetching),
    errorUpdateCount:
      failuresOf(runs) +
      firstOnes.reduce((sum, query) => sum + failuresOf(query), 0),
    someLost: journals.some(lostOne),
    refetch: () => {
      void runs.refetch();
      for (const query of journals) {
        if (query.isError) {
          void query.refetch();
        }
      }
    },
    demand,
  };
}
