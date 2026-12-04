import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { listTaskServers, type TaskServerResponseDto } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';

export const taskServerKeys = {
  all: ['servers'] as const,
  forTask: (taskId?: string) => ['servers', 'task', taskId ?? null] as const,
};

const POLL_MS = 30_000;

export function useTaskServers(
  teamId: string | undefined,
  taskId: string | null | undefined,
): UseQueryResult<TaskServerResponseDto[]> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: taskServerKeys.forTask(taskId ?? undefined),
    enabled: Boolean(teamId) && Boolean(taskId),
    refetchInterval: livePollMs,
    queryFn: async () => {
      const { data } = await listTaskServers({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
