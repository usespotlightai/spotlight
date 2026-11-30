import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { refreshTask, type TaskRef } from '@/hooks/api/useSendMessage';
import { startTaskOver, type TaskResponseDto } from '@/lib/api';

export function useStartTaskOver(): UseMutationResult<
  TaskResponseDto,
  Error,
  TaskRef
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, taskId }: TaskRef) => {
      const { data } = await startTaskOver({
        path: { teamId, taskId },
        throwOnError: true,
      });
      return data;
    },
    onSettled: (_task, _error, { teamId }) => refreshTask(queryClient, teamId),
  });
}
