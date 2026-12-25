import {
  type QueryClient,
  type QueryExecuteOptions,
  type QueryKey,
  useIsRestoring,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';

import { insightsPages } from '@/hooks/api/aheadInsights';
import {
  inboxPages,
  type Loading,
  taskPages,
  type TeamTask,
} from '@/hooks/api/aheadPages';
import { tasksQuery } from '@/hooks/api/taskQueries';
import { chatsQuery } from '@/hooks/api/useChats';
import { harnessesQuery } from '@/hooks/api/useHarnesses';
import { inboxQuery } from '@/hooks/api/useInbox';
import { linesQuery } from '@/hooks/api/useLines';
import { teamRunsQuery } from '@/hooks/api/useTeamRuns';
import { askForLastingStorage } from '@/lib/lasting-storage';
import { liveStaleTime } from '@/lib/live';
import {
  createLoadAhead,
  isRefused,
  type LoadAhead,
  readKept,
} from '@/lib/load-ahead';
import { nonEmpty } from '@/lib/non-empty';
import { queryCacheOwner, savedDataIsComplete } from '@/lib/query-cache';

export const LOAD_AHEAD_AFTER_MS = 5_000;
export const LOAD_AHEAD_EVERY_MS = 60_000;

const LINES_STALE_MS = 10 * 60_000;
const SEARCHED_AGAIN_AFTER_MS = 5 * 60_000;

const read = <T, K extends QueryKey>(
  client: QueryClient,
  query: QueryExecuteOptions<T, Error, T, T, K>,
): Promise<T> =>
  readKept(client, {
    queryKey: query.queryKey,
    read: () => client.query({ staleTime: liveStaleTime(), ...query }),
  });

// One list that the server refuses does not keep the rest from loading.
const orNone = <T>(items: Promise<T[]>): Promise<T[]> =>
  items.catch((error: unknown) => {
    if (isRefused(error)) {
      return [];
    }

    throw error;
  });

const searchedList = async <T, K extends QueryKey>(
  client: QueryClient,
  query: QueryExecuteOptions<T[], Error, T[], T[], K>,
): Promise<void> => {
  const at = client.getQueryState(query.queryKey)?.dataUpdatedAt ?? 0;

  if (Date.now() - at > SEARCHED_AGAIN_AFTER_MS) {
    await orNone(read(client, query));
  }
};

const tasksOf = async (
  client: QueryClient,
  teamId: string,
): Promise<TeamTask[]> => {
  const [tasks] = await Promise.all([
    orNone(read(client, tasksQuery(teamId))),
    orNone(read(client, { ...linesQuery(teamId), staleTime: LINES_STALE_MS })),
    searchedList(client, chatsQuery(teamId)),
    searchedList(client, teamRunsQuery(teamId)),
  ]);

  return tasks.map((task) => ({ teamId, task }));
};

type Loads = {
  readonly inbox: LoadAhead;
  readonly tasks: LoadAhead;
  readonly insights: LoadAhead;
};

const loadRound = async (
  loading: Loading,
  load: Loads,
  teamIds: readonly string[],
): Promise<boolean> => {
  const { client, slug, stopped } = loading;

  await orNone(read(client, harnessesQuery(slug)));
  const loaded = [
    await load.inbox(
      inboxPages(loading, await orNone(read(client, inboxQuery(slug)))),
      stopped,
    ),
  ];

  if (stopped()) {
    return false;
  }

  const tasks = (
    await Promise.all(teamIds.map((teamId) => tasksOf(client, teamId)))
  ).flat();

  loaded.push(await load.tasks(taskPages(loading, tasks), stopped));
  loaded.push(await load.insights(insightsPages(client, teamIds), stopped));

  return loaded.every(Boolean);
};

export function useLoadAhead(
  slug: string | undefined,
  teams: readonly { readonly id: string }[] | undefined,
): void {
  const client = useQueryClient();
  const restoring = useIsRestoring();
  const teamKey = teams?.map((team) => team.id).join(' ');

  useEffect(() => {
    if (restoring || !nonEmpty(slug) || teamKey === undefined) {
      return;
    }

    let closed = false;
    const owner = queryCacheOwner();
    const stopped = () =>
      closed ||
      !navigator.onLine ||
      document.visibilityState !== 'visible' ||
      queryCacheOwner() !== owner;
    const load = {
      inbox: createLoadAhead(client, `${slug} inbox`),
      tasks: createLoadAhead(client, `${slug} tasks`),
      insights: createLoadAhead(client, `${slug} insights`),
    };
    const teamIds = teamKey.split(' ').filter(nonEmpty);
    let next: ReturnType<typeof setTimeout>;

    const round = async () => {
      if (!stopped()) {
        const whole = await loadRound(
          { client, slug, stopped },
          load,
          teamIds,
        ).catch(() => false);

        if (whole) {
          await savedDataIsComplete();
          void askForLastingStorage();
        }
      }

      if (!closed) {
        next = setTimeout(() => void round(), LOAD_AHEAD_EVERY_MS);
      }
    };

    next = setTimeout(() => void round(), LOAD_AHEAD_AFTER_MS);

    return () => {
      closed = true;
      clearTimeout(next);
    };
  }, [client, restoring, slug, teamKey]);
}
