import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';

import { searchabilityKeys } from '@/hooks/api/useStationSearchability';
import {
  dropReplaySetEntry,
  readReplaySet,
  type ReplaySetResponseDto,
} from '@/lib/api';
import { notFound } from '@/lib/error';
import { retryQuery } from '@/lib/query-retry';

const replaySetKeys = {
  all: ['replay-set'] as const,
  ofStation: (teamId: string, stationId: string) =>
    ['replay-set', teamId, stationId] as const,
};

export function useReplaySet(
  teamId: string,
  stationId: string,
): UseQueryResult<ReplaySetResponseDto> {
  return useQuery({
    queryKey: replaySetKeys.ofStation(teamId, stationId),
    retry: (failures, error) => !notFound(error) && retryQuery(failures, error),
    queryFn: async () => {
      const { data } = await readReplaySet({
        path: { teamId, stationId },
        throwOnError: true,
      });
      return data;
    },
  });
}

type DropInput = { teamId: string; stationId: string; runId: string };

export function useDropReplaySetEntry(): UseMutationResult<
  ReplaySetResponseDto,
  Error,
  DropInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, stationId, runId }: DropInput) => {
      const { data } = await dropReplaySetEntry({
        path: { teamId, stationId, runId },
        throwOnError: true,
      });
      return data;
    },
    onSuccess: (set, { teamId, stationId }) => {
      queryClient.setQueryData(replaySetKeys.ofStation(teamId, stationId), set);
      return queryClient.invalidateQueries({
        queryKey: searchabilityKeys.all,
      });
    },
  });
}
