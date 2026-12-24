import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { taskKeys } from '@/hooks/api/taskQueries';
import { inboxKeys } from '@/hooks/api/useInbox';
import { taskProposalKeys } from '@/hooks/api/useTaskProposals';
import { restoreTaskProposal } from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';
import { decidedAmong, type TaskProposal } from '@/lib/task-proposal';

type RestoreTaskProposalInput = {
  teamId: string;
  taskId: string;
  number: number;
};

export function useRestoreTaskProposal(): UseMutationResult<
  void,
  Error,
  RestoreTaskProposalInput,
  void
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      teamId,
      taskId,
      number,
    }: RestoreTaskProposalInput) => {
      const { response } = await restoreTaskProposal({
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
        (proposals) => proposals && decidedAmong(proposals, number, 'open'),
      );
    },
    onError: (_error, { taskId }) => {
      void queryClient.invalidateQueries({
        queryKey: taskProposalKeys.forTask(taskId),
      });
    },
  });
}
