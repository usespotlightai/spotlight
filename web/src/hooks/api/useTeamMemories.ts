import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { listTeamMemories, type MemoryResponseDto } from '@/lib/api';
import { type MemoryFilter, paramsOf } from '@/lib/memory';
import { required } from '@/lib/required';

const teamMemoryKeys = {
  forTeam: (teamId?: string) => ['team-memories', teamId ?? null] as const,
  listed: (teamId: string | undefined, filter: MemoryFilter) =>
    [...teamMemoryKeys.forTeam(teamId), 'listed', filter] as const,
  searched: (teamId: string, search: string) =>
    [...teamMemoryKeys.forTeam(teamId), 'search', search] as const,
};

const SEARCHED_AT_MOST = 5;

export const searchedMemoriesQuery = (
  teamId: string,
  search: string,
): SharedQuery<
  MemoryResponseDto[],
  ReturnType<typeof teamMemoryKeys.searched>
> =>
  queryOptions({
    queryKey: teamMemoryKeys.searched(teamId, search),
    queryFn: async ({ signal }) => {
      const { data } = await listTeamMemories({
        path: { teamId },
        query: { search },
        signal,
        throwOnError: true,
      });
      return data.slice(0, SEARCHED_AT_MOST);
    },
  });

export function useTeamMemories(
  teamId: string | undefined,
  filter: MemoryFilter,
): UseQueryResult<MemoryResponseDto[]> {
  return useQuery({
    queryKey: teamMemoryKeys.listed(teamId, filter),
    enabled: Boolean(teamId),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === teamId ? previous : undefined,
    queryFn: async () => {
      const { data } = await listTeamMemories({
        path: { teamId: required(teamId) },
        query: paramsOf(filter),
        throwOnError: true,
      });
      return data;
    },
  });
}
