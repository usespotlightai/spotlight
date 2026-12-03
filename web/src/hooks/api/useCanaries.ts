import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { type CanaryResponseDto, listCanaries } from '@/lib/api';
import { required } from '@/lib/required';

const READ_EVERY_MS = 60_000;

export const canaryKeys = {
  all: ['canaries'] as const,
  ofTeam: (teamId: string | undefined) => ['canaries', teamId ?? null] as const,
};

// The team's canaries, running and recent, newest first.
export function useCanaries(
  teamId: string | undefined,
): UseQueryResult<readonly CanaryResponseDto[]> {
  return useQuery({
    queryKey: canaryKeys.ofTeam(teamId),
    enabled: Boolean(teamId),
    refetchInterval: READ_EVERY_MS,
    queryFn: async () => {
      const { data } = await listCanaries({
        path: { teamId: required(teamId) },
        throwOnError: true,
      });
      return data.items;
    },
  });
}
