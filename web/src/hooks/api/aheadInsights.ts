import type { QueryClient } from '@tanstack/react-query';

import { type InsightsQuery, queriesOfView } from '@/hooks/api/insightsQueries';
import {
  DEFAULT_PERIOD,
  type InsightsPeriod,
  type InsightsTab,
} from '@/lib/insights';
import { type AheadPage, readKept } from '@/lib/load-ahead';

export const INSIGHTS_AGAIN_AFTER_MS = 60 * 60_000;

const TABS_AHEAD: readonly InsightsTab[] = [
  'overview',
  'cost',
  'people',
  'productivity',
  'stations',
  'tools',
];

const pickedPeriodKey = (teamId: string) => ['insights-period', teamId];

export const keepPickedPeriod = (
  client: QueryClient,
  teamId: string,
  period: InsightsPeriod,
): void => {
  client.setQueryData<InsightsPeriod>(pickedPeriodKey(teamId), period);
};

const periodsOf = (
  client: QueryClient,
  teamId: string,
): ReadonlySet<InsightsPeriod> =>
  new Set([
    DEFAULT_PERIOD,
    client.getQueryData<InsightsPeriod>(pickedPeriodKey(teamId)) ??
      DEFAULT_PERIOD,
  ]);

export const viewReadAt = (
  client: QueryClient,
  queries: readonly InsightsQuery[],
): number | null => {
  const states = queries.map(({ queryKey }) => client.getQueryState(queryKey));

  return states.every((state) => state?.data !== undefined)
    ? Math.min(...states.map((state) => state?.dataUpdatedAt ?? 0))
    : null;
};

const insightsPage = (
  client: QueryClient,
  id: string,
  queries: readonly InsightsQuery[],
  readAt: number | null,
): AheadPage => ({
  id,
  version: String(readAt),
  mainKey: queries[0].queryKey,
  load: async () => {
    await Promise.all(
      queries.map((query) =>
        readKept(client, {
          queryKey: query.queryKey,
          read: () => query.read(client, INSIGHTS_AGAIN_AFTER_MS),
        }),
      ),
    );
  },
});

export const insightsPages = (
  client: QueryClient,
  teamIds: readonly string[],
): AheadPage[] =>
  teamIds.flatMap((teamId) =>
    [...periodsOf(client, teamId)].flatMap((period) =>
      TABS_AHEAD.flatMap((tab) => {
        const queries = queriesOfView(teamId, {
          tab,
          period,
          filter: {},
          page: 1,
        });
        const readAt = viewReadAt(client, queries);

        return readAt !== null && Date.now() - readAt < INSIGHTS_AGAIN_AFTER_MS
          ? []
          : [
              insightsPage(
                client,
                `${teamId} ${period} ${tab}`,
                queries,
                readAt,
              ),
            ];
      }),
    ),
  );
