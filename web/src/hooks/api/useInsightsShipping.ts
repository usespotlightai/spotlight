import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import {
  type InsightsShippingResponseDto,
  readInsightsShipping,
} from '@/lib/api';
import type { InsightsPeriod } from '@/lib/insights';
import { keepTeamPeriod } from '@/lib/query';
import { required } from '@/lib/required';

const insightsShippingKeys = {
  forTeam: (teamId: string | undefined, period: InsightsPeriod) =>
    ['insights', 'shipping', teamId ?? null, period] as const,
};

export const insightsShippingQuery = (
  teamId: string | undefined,
  period: InsightsPeriod,
): SharedQuery<
  InsightsShippingResponseDto,
  ReturnType<typeof insightsShippingKeys.forTeam>
> =>
  queryOptions({
    queryKey: insightsShippingKeys.forTeam(teamId, period),
    enabled: Boolean(teamId),
    queryFn: async (): Promise<InsightsShippingResponseDto> => {
      const { data } = await readInsightsShipping({
        path: { teamId: required(teamId) },
        query: { period },
        throwOnError: true,
      });
      return data;
    },
  });

export function useInsightsShipping(
  teamId: string | undefined,
  period: InsightsPeriod,
): UseQueryResult<InsightsShippingResponseDto> {
  return useQuery({
    ...insightsShippingQuery(teamId, period),
    placeholderData: keepTeamPeriod(teamId),
  });
}
