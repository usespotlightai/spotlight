import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { runningReplaysKeys } from '@/hooks/api/useStationRunningReplays';
import { stopReplayCheck, stopSearch } from '@/lib/api';

export type StopRunningInput =
  | { kind: 'search'; teamId: string; id: string }
  | { kind: 'check'; teamId: string; id: string };

// Stops a station's running search or replay check; its queued replay runs are dropped.
export function useStopRunningReplays(): UseMutationResult<
  void,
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
        return;
      }

      await stopReplayCheck({
        path: { teamId: input.teamId, checkId: input.id },
        throwOnError: true,
      });
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: runningReplaysKeys.all }),
  });
}
