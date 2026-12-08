import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  readStationSearchability,
  type StationSearchabilityResponseDto,
} from '@/lib/api';
import { notFound } from '@/lib/error';
import { nonEmpty } from '@/lib/non-empty';
import { retryQuery } from '@/lib/query-retry';
import { required } from '@/lib/required';

export const searchabilityKeys = {
  all: ['station-searchability'] as const,
  ofStation: (teamId?: string, stationId?: string) =>
    ['station-searchability', teamId ?? null, stationId ?? null] as const,
};

export function useStationSearchability(
  teamId?: string,
  stationId?: string,
): UseQueryResult<StationSearchabilityResponseDto> {
  return useQuery({
    queryKey: searchabilityKeys.ofStation(teamId, stationId),
    enabled: nonEmpty(teamId) && nonEmpty(stationId),
    retry: (failures, error) => !notFound(error) && retryQuery(failures, error),
    queryFn: async () => {
      const { data } = await readStationSearchability({
        path: { teamId: required(teamId), stationId: required(stationId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
