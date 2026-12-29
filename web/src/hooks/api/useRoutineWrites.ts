import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import { cancelRoutine, resumeRoutine } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type RoutineRef = { agentId: string; routineId: string };

const useRoutineWrite = (
  write: typeof cancelRoutine | typeof resumeRoutine,
): UseMutationResult<void, Error, RoutineRef> => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (path: RoutineRef) => {
      const { response } = await write({ path, throwOnError: true });
      await refreshAfterWrite(queryClient, response, [
        agentKeys.routines(path.agentId),
      ]);
    },
  });
};

export const useCancelRoutine = (): UseMutationResult<
  void,
  Error,
  RoutineRef
> => useRoutineWrite(cancelRoutine);

export const useResumeRoutine = (): UseMutationResult<
  void,
  Error,
  RoutineRef
> => useRoutineWrite(resumeRoutine);
