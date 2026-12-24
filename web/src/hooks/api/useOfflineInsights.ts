import { useIsRestoring, useQueryClient } from '@tanstack/react-query';

import { viewReadAt } from '@/hooks/api/aheadInsights';
import { queriesOfView } from '@/hooks/api/insightsQueries';
import { useOnline } from '@/hooks/useOnline';
import type { InsightsView } from '@/lib/insights';

export type OfflineInsights = { readonly readAt: number | null };

export function useOfflineInsights(
  teamId: string,
  view: InsightsView,
): OfflineInsights | null {
  const client = useQueryClient();
  const restoring = useIsRestoring();
  const online = useOnline();

  return online || restoring || view.tab === 'patterns'
    ? null
    : { readAt: viewReadAt(client, queriesOfView(teamId, view)) };
}
