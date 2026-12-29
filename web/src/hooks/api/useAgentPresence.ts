import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import { type AgentPresenceResponseDto, listAgentPresence } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';

const POLL_MS = 10_000;

/** What each agent of the workspace is doing right now. */
export function useAgentPresence(
  slug: string | undefined,
): UseQueryResult<AgentPresenceResponseDto[]> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: agentKeys.presence(slug),
    enabled: nonEmpty(slug),
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      const { data } = await listAgentPresence({
        path: { slug: required(slug) },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}
