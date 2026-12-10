import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { listTeamMemorySets } from '@/lib/api';
import type { MemorySet } from '@/lib/memory';

const memorySetKeys = {
  forTeam: (teamId: string) => ['memory-sets', teamId] as const,
};

export function useMemorySets(teamId: string): UseQueryResult<MemorySet[]> {
  return useQuery({
    queryKey: memorySetKeys.forTeam(teamId),
    queryFn: async () => {
      const { data } = await listTeamMemorySets({
        path: { teamId },
        throwOnError: true,
      });
      return data;
    },
  });
}
