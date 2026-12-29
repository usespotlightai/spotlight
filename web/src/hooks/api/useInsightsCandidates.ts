import {
  queryOptions,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import type { SharedQuery } from '@/hooks/api/sharedQuery';
import { readReplayedCandidates } from '@/lib/api';
import type { InsightsPeriod } from '@/lib/insights';
import type { InsightsCandidates } from '@/lib/insights-candidates';
import { keepTeamPeriod } from '@/lib/query';
import { required } from '@/lib/required';

const insightsCandidatesKeys = {
  forTeam: (teamId: string | undefined, period: InsightsPeriod) =>
    ['insights', 'candidates', teamId ?? null, period] as const,
};

export const insightsCandidatesQuery = (
  teamId: string | undefined,
  period: InsightsPeriod,
): SharedQuery<
  InsightsCandidates,
  ReturnType<typeof insightsCandidatesKeys.forTeam>
> =>
  queryOptions({
    queryKey: insightsCandidatesKeys.forTeam(teamId, period),
    enabled: Boolean(teamId),
    queryFn: async (): Promise<InsightsCandidates> => {
      const { data } = await readReplayedCandidates({
        path: { teamId: required(teamId) },
        query: { period },
        throwOnError: true,
      });
      return data;
    },
  });

export function useInsightsCandidates(
  teamId: string | undefined,
  period: InsightsPeriod,
): UseQueryResult<InsightsCandidates> {
  return useQuery({
    ...insightsCandidatesQuery(teamId, period),
    placeholderData: keepTeamPeriod(teamId),
  });
}
