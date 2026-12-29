import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import {
  type AgentSettingsResponseDto,
  pauseAgent,
  resumeAgent,
} from '@/lib/api';
import { refreshAfterWrite } from '@/lib/live-writes';

type PauseAgentInput = { agentId: string; paused: boolean };

export function usePauseAgent(): UseMutationResult<
  void,
  Error,
  PauseAgentInput
> {
  const queryClient = useQueryClient();
  const show = ({ agentId, paused }: PauseAgentInput) =>
    queryClient.setQueryData<AgentSettingsResponseDto>(
      agentKeys.settings(agentId),
      (settings) => settings && { ...settings, paused },
    );

  return useMutation({
    meta: { optimistic: true },
    mutationFn: async ({ agentId, paused }: PauseAgentInput) => {
      const { response } = await (paused ? pauseAgent : resumeAgent)({
        path: { agentId },
        throwOnError: true,
      });
      await refreshAfterWrite(queryClient, response, [agentKeys.all]);
    },
    onMutate: (input) => {
      show(input);
    },
    onError: (_error, { agentId, paused }) => {
      show({ agentId, paused: !paused });
    },
  });
}
