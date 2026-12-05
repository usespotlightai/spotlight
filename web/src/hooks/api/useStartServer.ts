import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { taskServerKeys } from '@/hooks/api/useTaskServers';
import { startServer, type ServerStartResponseDto } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type StartServerInput = {
  taskId: string;
  port: number;
};

export function useStartServer(): UseMutationResult<
  ServerStartResponseDto['outcome'],
  Error,
  StartServerInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ taskId, port }: StartServerInput) => {
      const { data, response } = await startServer({
        body: { task: taskId, port },
        throwOnError: true,
      });
      void refreshAfterWrite(queryClient, response, [
        taskServerKeys.forTask(taskId),
      ]);
      return data.outcome;
    },
  });
}
