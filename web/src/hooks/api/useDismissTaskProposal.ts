import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { taskKeys } from '@/hooks/api/taskQueries';
import { inboxKeys } from '@/hooks/api/useInbox';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import { dismissTaskProposal } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';
import { decidedAmong, type TaskProposal } from '@/lib/task-proposal';

type DismissTaskProposalInput = {
  teamId: string;
  taskId: string;
  number: number;
  because: string;
};

export function useDismissTaskProposal(): UseMutationResult<
  void,
  Error,
  DismissTaskProposalInput,
  void
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      teamId,
      taskId,
      number,
      because,
    }: DismissTaskProposalInput) => {
      const { response } = await dismissTaskProposal({
        path: { teamId, taskId, number },
        body: { because },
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
        (proposals) =>
          proposals && decidedAmong(proposals, number, 'dismissed'),
      );
    },
    onError: (_error, { taskId }) => {
      void queryClient.invalidateQueries({
        queryKey: taskProposalKeys.forTask(taskId),
      });
    },
  });
}
