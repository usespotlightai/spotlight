import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import { withChange } from '@/lib/agent-settings';
import {
  type AgentSettingsResponseDto,
  changeAgentSettings,
  type ChangeAgentRequestDto,
} from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type ChangeAgentInput = {
  agentId: string;
  change: ChangeAgentRequestDto;
};

/** Saves one setting. It shows at once, and goes back when it could not be saved. */
export function useChangeAgent(): UseMutationResult<
  AgentSettingsResponseDto,
  Error,
  ChangeAgentInput,
  AgentSettingsResponseDto | undefined
> {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { optimistic: true },
    mutationFn: async ({ agentId, change }: ChangeAgentInput) => {
      const { data, response } = await changeAgentSettings({
        path: { agentId },
        body: change,
        throwOnError: true,
      });
      queryClient.setQueryData(agentKeys.settings(agentId), data);
      void refreshAfterWrite(queryClient, response, [agentKeys.all]);
      return data;
    },
    onMutate: async ({ agentId, change }) => {
      const key = agentKeys.settings(agentId);
      await queryClient.cancelQueries({ queryKey: key });
      const before = queryClient.getQueryData<AgentSettingsResponseDto>(key);
      queryClient.setQueryData<AgentSettingsResponseDto>(
        key,
        (settings) => settings && withChange(settings, change),
      );
      return before;
    },
    onError: (_error, { agentId }, before) => {
      queryClient.setQueryData(agentKeys.settings(agentId), before);
    },
  });
}
