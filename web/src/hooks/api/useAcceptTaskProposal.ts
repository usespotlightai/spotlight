import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { taskKeys } from '@/hooks/api/taskQueries';
import { inboxKeys } from '@/hooks/api/useInbox';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import { acceptTaskProposal } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';
import { decidedAmong, type TaskProposal } from '@/lib/task-proposal';

type AcceptTaskProposalInput = {
  teamId: string;
  taskId: string;
  number: number;
};

export function useAcceptTaskProposal(): UseMutationResult<
  void,
  Error,
  AcceptTaskProposalInput,
  void
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId, taskId, number }: AcceptTaskProposalInput) => {
      const { response } = await acceptTaskProposal({
        path: { teamId, taskId, number },
        throwOnError: true,
      });
      await refreshAfterWrite(queryClient, response, [
        taskProposalKeys.forTask(taskId),
        inboxKeys.all,
        taskKeys.forTeam(teamId),
      ]);
    },
    onMutate: async ({ taskId, number }) => {
      const key = taskProposalKeys.forTask(taskId);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<TaskProposal[]>(
        key,
        (proposals) => proposals && decidedAmong(proposals, number, 'accepted'),
      );
    },
    onError: (_error, { taskId }) => {
      void queryClient.invalidateQueries({
        queryKey: taskProposalKeys.forTask(taskId),
      });
    },
  });
}
