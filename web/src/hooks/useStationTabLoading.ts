import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useInsightsOverview } from '@/hooks/api/useInsightsOverview';
import { useStationInsights } from '@/hooks/api/useStationInsights';
import { useStationSearchability } from '@/hooks/api/useStationSearchability';
import { DEFAULT_PERIOD } from '@/lib/insights';
import { loading } from '@/lib/query';
import type { StationTab } from '@/lib/station';
import { neverRan } from '@/lib/station-insights';

type StationIds = {
  readonly teamId?: string;
  readonly lineId?: string;
  readonly stationId?: string;
};

export function useStationTabLoading(
  tab: StationTab | null,
  { teamId, lineId, stationId }: StationIds,
): boolean {
  const outcomes = useStationInsights(teamId, lineId, stationId);
  const overview = useInsightsOverview(
    tab === 'activity' ? teamId : undefined,
    DEFAULT_PERIOD,
  );
  const searchability = useStationSearchability(
    tab === 'activity' ? teamId : undefined,
    stationId,
  );
  const harnesses = useHarnesses();

  if (tab === 'activity') {
    return neverRan(outcomes.data)
      ? loading(searchability)
      : [outcomes, overview, searchability].some(loading);
  }
  if (tab === 'config') {
    return [outcomes, harnesses].some(loading);
  }
  return false;
}
