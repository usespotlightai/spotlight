import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import type { PagedList } from '@/hooks/api/usePagedList';
import { useSyncedList } from '@/hooks/api/useSyncedList';
import {
  listTeamRuns,
  readRunChanges,
  readTeamRun,
  type TeamRunResponseDto,
} from '@/lib/api';
import { liveStaleTime, useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';
import {
  inTextOrder,
  readSynced,
  type SyncedList,
  syncedListKeys,
} from '@/lib/synced-list';

export const teamRunKeys = {
  all: ['runs'] as const,
  forTeam: (teamId?: string) => ['runs', 'team', teamId ?? null] as const,
  one: (teamId?: string, runId?: string) =>
    ['runs', 'team', teamId ?? null, 'run', runId ?? null] as const,
  searched: (teamId: string, search: string) =>
    ['runs', 'team', teamId, 'search', search] as const,
};

const SEARCHED_AT_MOST = 5;

// The team's runs whose task title holds each word of a search, or whose id begins with it.
export const searchedTeamRunsQuery = (
  teamId: string,
  search: string,
): SharedQuery<TeamRunResponseDto[], ReturnType<typeof teamRunKeys.searched>> =>
  queryOptions({
    queryKey: teamRunKeys.searched(teamId, search),
    queryFn: async ({ signal }) => {
      const { data } = await listTeamRuns({
        path: { teamId },
        query: { search, limit: SEARCHED_AT_MOST },
        signal,
        throwOnError: true,
      });
      return data.items;
    },
  });

const POLL_MS = 10_000;

const runList = (teamId: string): SyncedList<TeamRunResponseDto> => ({
  recordsKey: syncedListKeys.one('runs', teamId),
  idOf: (run) => run.id,
  inOrder: (a, b) =>
    inTextOrder(b.startedAt, a.startedAt) || inTextOrder(b.id, a.id),
  readChanges: async (since, { signal }) => {
    const { data } = await readRunChanges({
      path: { teamId },
      query: { since },
      signal,
      throwOnError: true,
    });
    return data;
  },
  readPage: async (before, { signal }) => {
    const { data } = await listTeamRuns({
      path: { teamId },
      query: { before },
      signal,
      throwOnError: true,
    });
    return data;
  },
});

export const teamRunsQuery = (
  teamId: string,
): SharedQuery<TeamRunResponseDto[], ReturnType<typeof teamRunKeys.forTeam>> =>
  queryOptions({
    queryKey: teamRunKeys.forTeam(teamId),
    queryFn: ({ client, signal }) =>
      readSynced(client, runList(teamId), signal),
  });

export function useTeamRuns(
  teamId: string | undefined,
): PagedList<TeamRunResponseDto> {
  return useSyncedList({
    queryKey: teamRunKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    pollMs: POLL_MS,
    list: runList(teamId ?? ''),
  });
}

export const teamRunQuery = (
  teamId: string | undefined,
  runId: string | undefined,
): SharedQuery<TeamRunResponseDto, ReturnType<typeof teamRunKeys.one>> =>
  queryOptions({
    queryKey: teamRunKeys.one(teamId, runId),
    enabled: Boolean(teamId) && Boolean(runId),
    queryFn: async () => {
      const { data } = await readTeamRun({
        path: { teamId: required(teamId), runId: required(runId) },
        throwOnError: true,
      });
      return data;
    },
  });

export function useTeamRun(
  teamId: string | undefined,
  runId: string | undefined,
): UseQueryResult<TeamRunResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    ...teamRunQuery(teamId, runId),
    refetchInterval: livePollMs,
    staleTime: liveStaleTime,
  });
}
