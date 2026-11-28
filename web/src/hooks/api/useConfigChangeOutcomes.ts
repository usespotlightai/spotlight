import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { readConfigChangeOutcomes } from '@/lib/api';
import type { ConfigChangeOutcomes } from '@/lib/config-change-outcomes';
import type { InsightsPeriod } from '@/lib/insights';
import { keepTeamPeriod } from '@/lib/query';
import { required } from '@/lib/required';

const configChangeOutcomesKeys = {
  forTeam: (teamId: string | undefined, period: InsightsPeriod) =>
    ['insights', 'config-change-outcomes', teamId ?? null, period] as const,
};

const configChangeOutcomesQuery = (
  teamId: string | undefined,
  period: InsightsPeriod,
) =>
  queryOptions({
    queryKey: configChangeOutcomesKeys.forTeam(teamId, period),
    enabled: Boolean(teamId),
    queryFn: async (): Promise<ConfigChangeOutcomes> => {
      const { data } = await readConfigChangeOutcomes({
        path: { teamId: required(teamId) },
        query: { period },
        throwOnError: true,
      });
      return data;
    },
  });

export function useConfigChangeOutcomes(
  teamId: string | undefined,
  period: InsightsPeriod,
): UseQueryResult<ConfigChangeOutcomes> {
  return useQuery({
    ...configChangeOutcomesQuery(teamId, period),
    placeholderData: keepTeamPeriod(teamId),
  });
}
