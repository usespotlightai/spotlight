import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import {
  type BuiltInIntegrationResponseDto,
  listBuiltInIntegrations,
} from '@/lib/api';
import { required } from '@/lib/required';

export const builtInIntegrationKeys = {
  forTeam: (teamId?: string) =>
    ['built-in-integrations', teamId ?? null] as const,
};

/** The integrations that a team can add without a definition of its own. */
export function useBuiltInIntegrations(
  teamId: string | undefined,
): UseQueryResult<BuiltInIntegrationResponseDto[]> {
  return useQuery({
    queryKey: builtInIntegrationKeys.forTeam(teamId),
    enabled: Boolean(teamId),
    queryFn: async () => {
      const { data } = await listBuiltInIntegrations({
        path: { teamId: required(teamId) },
        throwOnError: true,
      });
      return data;
    },
  });
}
