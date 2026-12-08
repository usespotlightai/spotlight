import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';

import { runningReplaysKeys } from '@/hooks/api/useStationRunningReplays';
import { searchabilityKeys } from '@/hooks/api/useStationSearchability';
import {
  type CalibrationPlanResponseDto,
  readCalibrationPlan,
  startStationCalibration,
} from '@/lib/api';

const planKeys = {
  all: ['calibration-plan'] as const,
  ofStation: (teamId: string, stationId: string) =>
    ['calibration-plan', teamId, stationId] as const,
};

// What a calibration started now would replay and cost, read only while someone is about to start one.
export function useCalibrationPlan(
  teamId: string,
  stationId: string,
  enabled: boolean,
): UseQueryResult<CalibrationPlanResponseDto> {
  return useQuery({
    queryKey: planKeys.ofStation(teamId, stationId),
    enabled,
    staleTime: 0,
    queryFn: async () => {
      const { data } = await readCalibrationPlan({
        path: { teamId, stationId },
        throwOnError: true,
      });
      return data;
    },
  });
}

// Starts a calibration of the station; it then shows among the station's running work.
export function useStartCalibration(): UseMutationResult<
  unknown,
  Error,
  { teamId: string; stationId: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, stationId }) => {
      await startStationCalibration({
        path: { teamId, stationId },
        throwOnError: true,
      });
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: runningReplaysKeys.all }),
        queryClient.invalidateQueries({ queryKey: searchabilityKeys.all }),
        queryClient.invalidateQueries({ queryKey: planKeys.all }),
      ]),
  });
}
