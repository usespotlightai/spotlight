import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { type PagedList, usePagedList } from '@/hooks/api/usePagedList';
import { listTeamRuns, readTeamRun, type TeamRunResponseDto } from '@/lib/api';
import { liveStaleTime, useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';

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

export function useTeamRuns(
  teamId: string | undefined,
): PagedList<TeamRunResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);

  return usePagedList({
    queryKey: teamRunKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    pollMs: livePollMs,
    staleTime: liveStaleTime,
    keyOf: (run) => run.id,
    fetchPage: async (before?: string) => {
      const { data } = await listTeamRuns({
        path: { teamId: required(teamId) },
        query: { before },
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useTeamRun(
  teamId: string | undefined,
  runId: string | undefined,
): UseQueryResult<TeamRunResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: teamRunKeys.one(teamId, runId),
    enabled: Boolean(teamId) && Boolean(runId),
    refetchInterval: livePollMs,
    staleTime: liveStaleTime,
    queryFn: async () => {
      const { data } = await readTeamRun({
        path: { teamId: required(teamId), runId: required(runId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
