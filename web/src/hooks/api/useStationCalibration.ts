import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  readStationCalibration,
  type StationCalibrationResponseDto,
} from '@/lib/api';
import { notFound } from '@/lib/error';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { retryQuery } from '@/lib/query-retry';
import { required } from '@/lib/required';

const POLL_MS = 30_000;

// Nothing runs that this reading waits for, so only a new calibration can change it.
const QUIET_POLL_MS = 5 * 60_000;

const underway = (calibration?: StationCalibrationResponseDto): boolean =>
  calibration === undefined ||
  calibration.measuringReplayId !== null ||
  (calibration.oracle !== null && calibration.oracle.endedAt === null);

const calibrationKeys = {
  ofStation: (teamId?: string, stationId?: string) =>
    ['station-calibration', teamId ?? null, stationId ?? null] as const,
};

export function useStationCalibration(
  teamId?: string,
  stationId?: string,
): UseQueryResult<StationCalibrationResponseDto> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: calibrationKeys.ofStation(teamId, stationId),
    enabled: nonEmpty(teamId) && nonEmpty(stationId),
    refetchInterval: ({ state }) => {
      if (notFound(state.error)) {
        return false;
      }

      return underway(state.data) ? livePollMs : QUIET_POLL_MS;
    },
    retry: (failures, error) => !notFound(error) && retryQuery(failures, error),
    queryFn: async () => {
      const { data } = await readStationCalibration({
        path: { teamId: required(teamId), stationId: required(stationId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
