import { useQuery } from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { readMainChat } from '@/lib/api';

const POLL_MS = 10_000;

/** Whether somebody on the team has written to the agent in its main chat. */
export function useAgentMet(teamId: string, agentId: string): boolean {
  const { data: met = false } = useQuery<boolean>({
    queryKey: [...chatKeys.each, 'met', agentId],
    refetchInterval: (query) => (query.state.data === true ? false : POLL_MS),
    queryFn: async ({ signal }) => {
      const { data, response } = await readMainChat({
        path: { teamId, agentId },
        signal,
      });

      // No main chat yet: the agent has not written its first message.
      if (!data && response?.status !== 404) {
        throw new Error('The main chat could not be read.');
      }

      return (
        data?.messages.some(
          (message) => message.kind === 'message' && message.author !== null,
        ) ?? false
      );
    },
  });

  return met;
}
