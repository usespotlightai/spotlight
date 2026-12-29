import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { listChats } from '@/lib/api';
import { useLivePoll } from '@/lib/live';

const POLL_MS = 15_000;

/** Whether the viewer has any chat on a team. */
export function useHasChats(
  teamId: string,
  enabled = true,
): UseQueryResult<boolean> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: chatKeys.any(teamId),
    enabled,
    refetchInterval: pollMs,
    queryFn: async ({ signal }) => {
      const { data } = await listChats({
        path: { teamId },
        query: { limit: 1 },
        signal,
        throwOnError: true,
      });
      return data.items.length > 0;
    },
  });
}
