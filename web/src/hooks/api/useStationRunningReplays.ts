import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { readStationRunningReplays } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';
import type { StationRunningReplays } from '@/lib/station-open-work';

const POLL_MS = 30_000;

export const runningReplaysKeys = {
  all: ['station-running-replays'] as const,
  forStation: (teamId?: string, lineId?: string, stationId?: string) =>
    [
      'station-running-replays',
      teamId ?? null,
      lineId ?? null,
      stationId ?? null,
    ] as const,
};

export function useStationRunningReplays(
  teamId?: string,
  lineId?: string,
  stationId?: string,
): UseQueryResult<StationRunningReplays> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: runningReplaysKeys.forStation(teamId, lineId, stationId),
    enabled: nonEmpty(teamId) && nonEmpty(lineId) && nonEmpty(stationId),
    refetchInterval: livePollMs,
    queryFn: async () => {
      const { data } = await readStationRunningReplays({
        path: {
          teamId: required(teamId),
          lineId: required(lineId),
          stationId: required(stationId),
        },
        throwOnError: true,
      });
      return data;
    },
  });
}
