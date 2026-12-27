import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { agentKeys } from '@/lib/agent-keys';
import { listRoutines, type PlannedRoutineResponseDto } from '@/lib/api';

/** What the agent plans to do that the caller may see. */
export function useRoutines(
  agentId: string,
  enabled: boolean,
): UseQueryResult<PlannedRoutineResponseDto[]> {
  return useQuery({
    queryKey: agentKeys.routines(agentId),
    enabled,
    queryFn: async ({ signal }) => {
      const { data } = await listRoutines({
        path: { agentId },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}
