import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  readStationSearchability,
  type StationSearchabilityResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const searchabilityKeys = {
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
    queryFn: async () => {
      const { data } = await readStationSearchability({
        path: { teamId: required(teamId), stationId: required(stationId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
