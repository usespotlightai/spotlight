import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { NoRunsInPeriod } from '@/components/features/insights/NoRunsInPeriod';
import { SEVEN_TILES } from '@/components/features/insights/overview-layout';
import { StationsSkeleton } from '@/components/features/insights/StationsSkeleton';
import { StationsTable } from '@/components/features/insights/StationsTable';
import { useInsightsStations } from '@/hooks/api/useInsightsStations';
import { useScrollToHash } from '@/hooks/useScrollToHash';
import { t } from '@/lib/i18n';
import {
  BY_STATION_NOTE,
  type InsightsPeriod,
  type StationNames,
  tallyTiles,
  trendOf,
  workStationCount,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';

type StationsTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

export function StationsTab({ slug, teamId, period, names }: StationsTabProps) {
  const stations = useInsightsStations(teamId, period);
  useScrollToHash(Boolean(stations.data));

  if (loading(stations)) {
    return <StationsSkeleton stations={workStationCount(names)} />;
  }

  if (failed(stations) || !stations.data) {
    return (
      <InsightsFailed
        what={t('insights.stationsTab.theStations')}
        query={stations}
      />
    );
  }

  const {
    team,
    teamSeen,
    teamCounted,
    teamChanges,
    teamTrend,
    stations: reports,
  } = stations.data;

  if (reports.length === 0) {
    return (
      <NoRunsInPeriod slug={slug} teamId={teamId}>
        {t('insights.stationsTab.eachStationsRunsShowHere')}
      </NoRunsInPeriod>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      <InsightsTiles
        label={t('insights.stationsTab.theWholeTeam')}
        className={SEVEN_TILES}
      >
        {tallyTiles(team, teamSeen, teamChanges, trendOf(teamTrend)).map(
          (tile) => (
            <InsightsTile
              key={tile.id}
              label={tile.label}
              value={tile.value}
              detail={tile.detail}
              tooltip={tile.tooltip}
              delta={tile.delta}
              drill={tile.drill}
              trend={tile.trend}
            />
          ),
        )}
      </InsightsTiles>

      <InsightsCard
        flat
        title={t('insights.stationsTab.byStation')}
        description={BY_STATION_NOTE}
      >
        <StationsTable stations={reports} counted={teamCounted} names={names} />
      </InsightsCard>
    </div>
  );
}
