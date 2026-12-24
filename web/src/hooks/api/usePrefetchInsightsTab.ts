import { QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext } from 'react';

import { queriesOfView } from '@/hooks/api/insightsQueries';
import { linesQuery } from '@/hooks/api/useLines';
import type { InsightsPeriod, InsightsTab } from '@/lib/insights';
import { STALE_MS } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';

export function usePrefetchInsightsTab(
  teamId: string | undefined,
  period: InsightsPeriod,
): (tab: InsightsTab) => void {
  const client = useContext(QueryClientContext);

  return useCallback(
    (tab: InsightsTab) => {
      if (!client || !nonEmpty(teamId)) {
        return;
      }

      if (tab === 'patterns') {
        client
          .query({ ...linesQuery(teamId), staleTime: Infinity })
          .catch(() => undefined);
        return;
      }

      for (const query of queriesOfView(teamId, {
        tab,
        period,
        filter: {},
        page: 1,
      })) {
        if (client.getQueryData(query.queryKey) === undefined) {
          query.read(client, STALE_MS).catch(() => undefined);
        }
      }
    },
    [client, teamId, period],
  );
}
