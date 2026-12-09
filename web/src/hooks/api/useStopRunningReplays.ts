import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { runningReplaysKeys } from '@/hooks/api/useStationRunningReplays';
import { searchabilityKeys } from '@/hooks/api/useStationSearchability';
import { stopReplayCheck, stopSearch, stopStationCalibration } from '@/lib/api';

export type StopRunningInput =
  | { kind: 'search'; teamId: string; id: string }
  | { kind: 'check'; teamId: string; id: string }
  | { kind: 'calibration'; teamId: string; stationId: string; id: string };

// Stops a station's running search, calibration or replay check; its queued replay runs are dropped. Answers the stop's note: for a check whose baseline runs on for another check, one sentence saying so.
export function useStopRunningReplays(): UseMutationResult<
  string | null,
  Error,
  StopRunningInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: StopRunningInput) => {
      if (input.kind === 'search') {
        await stopSearch({
          path: { teamId: input.teamId, searchId: input.id },
          throwOnError: true,
        });
        return null;
      }
      if (input.kind === 'calibration') {
        await stopStationCalibration({
          path: {
            teamId: input.teamId,
            stationId: input.stationId,
            replayId: input.id,
          },
          throwOnError: true,
        });
        return null;
      }

      const { data } = await stopReplayCheck({
        path: { teamId: input.teamId, checkId: input.id },
        throwOnError: true,
      });

      return data.stopNote;
    },
    // What a stopped search or calibration replayed may change the station's reading.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: runningReplaysKeys.all }),
        queryClient.invalidateQueries({ queryKey: searchabilityKeys.all }),
      ]),
  });
}
