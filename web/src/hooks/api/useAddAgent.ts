import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { agentKeys } from '@/hooks/api/useAgents';
import { inboxKeys } from '@/hooks/api/useInbox';
import type { AgentDraft } from '@/lib/agent-draft';
import { avatarOf } from '@/lib/agent-response';
import { addAgent, type AgentSettingsResponseDto } from '@/lib/api';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { refreshAfterWrite } from '@/lib/live-writes';

type AddAgentInput = {
  teamId: string;
  draft: AgentDraft;
};

export function useAddAgent(): UseMutationResult<
  AgentSettingsResponseDto,
  Error,
  AddAgentInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    // The form shows the reason beside the name.
    meta: { quiet: true },
    mutationFn: async ({ teamId, draft }: AddAgentInput) => {
      const { data, error, response } = await addAgent({
        path: { teamId },
        body: {
          name: draft.name,
          role: draft.role.trim(),
          avatar: avatarOf(draft.look),
        },
      });

      if (!data) {
        throw new Error(messageOf(error, t('common.useAddAgent.error')));
      }

      await refreshAfterWrite(queryClient, response, [
        agentKeys.all,
        inboxKeys.all,
      ]);

      return data;
    },
  });
}
