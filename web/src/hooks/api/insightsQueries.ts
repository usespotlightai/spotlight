import type {
  QueryClient,
  QueryExecuteOptions,
  QueryKey,
} from '@tanstack/react-query';

import { insightsAgentConfigsQuery } from '@/hooks/api/useInsightsAgentConfigs';
import { insightsCandidatesQuery } from '@/hooks/api/useInsightsCandidates';
import { insightsChangesQuery } from '@/hooks/api/useInsightsChanges';
import { insightsCostQuery } from '@/hooks/api/useInsightsCost';
import { insightsFlowQuery } from '@/hooks/api/useInsightsFlow';
import { insightsMemoryQuery } from '@/hooks/api/useInsightsMemory';
import { insightsOverviewQuery } from '@/hooks/api/useInsightsOverview';
import { insightsPeopleQuery } from '@/hooks/api/useInsightsPeople';
import { insightsPullRequestListQuery } from '@/hooks/api/useInsightsPullRequestList';
import { insightsPullRequestsQuery } from '@/hooks/api/useInsightsPullRequests';
import { insightsShippingQuery } from '@/hooks/api/useInsightsShipping';
import { insightsStationsQuery } from '@/hooks/api/useInsightsStations';
import { insightsToolsQuery } from '@/hooks/api/useInsightsTools';
import { insightsTracesQuery } from '@/hooks/api/useInsightsTraces';
import type { InsightsView } from '@/lib/insights';
import { EVERY_AGENT_CONFIG } from '@/lib/insights-changes';

export type InsightsQuery = {
  readonly queryKey: QueryKey;
  readonly read: (client: QueryClient, staleTime: number) => Promise<unknown>;
};

const insightsQuery = <T, K extends QueryKey>(
  query: QueryExecuteOptions<T, Error, T, T, K>,
): InsightsQuery => ({
  queryKey: query.queryKey,
  read: (client, staleTime) => client.query({ ...query, staleTime }),
});

export const queriesOfView = (
  teamId: string,
  { tab, period, filter, page }: InsightsView,
): readonly InsightsQuery[] => {
  switch (tab) {
    case 'overview':
      return [insightsQuery(insightsOverviewQuery(teamId, period))];
    case 'cost':
      return [insightsQuery(insightsCostQuery(teamId, period))];
    case 'people':
      return [insightsQuery(insightsPeopleQuery(teamId, period))];
    case 'productivity':
      return [
        insightsQuery(insightsFlowQuery(teamId, period)),
        insightsQuery(insightsShippingQuery(teamId, period)),
        insightsQuery(insightsPullRequestsQuery(teamId, period)),
        insightsQuery(
          insightsPullRequestListQuery(teamId, period, filter, page),
        ),
      ];
    case 'stations':
      return [
        insightsQuery(insightsStationsQuery(teamId, period)),
        insightsQuery(insightsChangesQuery(teamId, period)),
        insightsQuery(
          insightsAgentConfigsQuery(teamId, period, EVERY_AGENT_CONFIG),
        ),
        insightsQuery(insightsCandidatesQuery(teamId, period)),
      ];
    case 'tools':
      return [
        insightsQuery(insightsToolsQuery(teamId, period)),
        insightsQuery(insightsMemoryQuery(teamId, period)),
      ];
    case 'traces':
      return [insightsQuery(insightsTracesQuery(teamId, period, filter))];
    case 'patterns':
      return [];
  }
};
