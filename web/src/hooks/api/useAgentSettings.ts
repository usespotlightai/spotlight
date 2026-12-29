import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import {
  type AgentSettingsResponseDto,
  type AgentSpendingResponseDto,
  readAgentSettings,
  readAgentSpending,
} from '@/lib/api';

export function useAgentSettings(
  agentId: string,
): UseQueryResult<AgentSettingsResponseDto> {
  return useQuery({
    queryKey: agentKeys.settings(agentId),
    queryFn: async ({ signal }) => {
      const { data } = await readAgentSettings({
        path: { agentId },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

export function useAgentSpending(
  agentId: string,
): UseQueryResult<AgentSpendingResponseDto> {
  return useQuery({
    queryKey: agentKeys.spending(agentId),
    queryFn: async ({ signal }) => {
      const { data } = await readAgentSpending({
        path: { agentId },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}
