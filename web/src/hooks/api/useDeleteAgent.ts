import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { agentKeys } from '@/lib/agent-keys';
import { deleteTeamAgent, type TeamAgentResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { refreshAfterWrite } from '@/lib/live-writes';

type DeleteAgentInput = { slug: string; agentId: string };

/** Deletes an agent with its team chat, goals, notebook and artifacts. */
export function useDeleteAgent(): UseMutationResult<
  void,
  Error,
  DeleteAgentInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    // The setting shows the reason beside the button.
    meta: { quiet: true },
    mutationFn: async ({ slug, agentId }: DeleteAgentInput) => {
      const { error, response } = await deleteTeamAgent({ path: { agentId } });

      if (error !== undefined) {
        throw new Error(
          messageOf(error, t('agents.agentSettings.deleteError')),
        );
      }

      queryClient.setQueryData<TeamAgentResponseDto[]>(
        agentKeys.inWorkspace(slug),
        (agents) => agents?.filter((each) => each.id !== agentId),
      );
      void refreshAfterWrite(queryClient, response, [
        agentKeys.inWorkspace(slug),
        chatKeys.all,
        inboxKeys.all,
      ]);
    },
  });
}
