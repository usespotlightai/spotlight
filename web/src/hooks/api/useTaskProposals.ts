import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { listTaskProposals } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { required } from '@/lib/required';
import type { TaskProposal } from '@/lib/task-proposal';

export const taskProposalKeys = {
  forTask: (taskId?: string) => ['task-proposals', taskId ?? null] as const,
};

const POLL_MS = 10_000;

export function useTaskProposals(
  teamId: string | undefined,
  taskId?: string,
): UseQueryResult<TaskProposal[]> {
  const livePollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: taskProposalKeys.forTask(taskId),
    enabled: Boolean(teamId) && Boolean(taskId),
    refetchInterval: livePollMs,
    queryFn: async () => {
      const { data } = await listTaskProposals({
        path: { teamId: required(teamId), taskId: required(taskId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
