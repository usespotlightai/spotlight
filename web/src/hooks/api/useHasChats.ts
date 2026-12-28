import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { listChats } from '@/lib/api';

/** Whether the viewer has any chat on a team. */
export function useHasChats(
  teamId: string,
  enabled = true,
): UseQueryResult<boolean> {
  return useQuery({
    queryKey: chatKeys.any(teamId),
    enabled,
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
