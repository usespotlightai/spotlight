import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import { BY_STATION_NOTE } from '@/lib/insights';
import { TALLY_TILES } from '@/lib/insights-tiles';
import { stationTableHeadings, TYPICAL_COUNTED } from '@/lib/station-insights';

export function StationsSkeleton({ stations }: { stations: number }) {
  return (
    <LoadingStatus
      label={t('insights.stationsSkeleton.loadingTheStations')}
      className="flex flex-col gap-10"
    >
      <InsightsTilesSkeleton
        label={t('insights.stationsSkeleton.theWholeTeam')}
        tiles={TALLY_TILES}
      />

      <InsightsCardSkeleton
        flat
        title={t('insights.stationsSkeleton.byStation')}
        description={BY_STATION_NOTE}
      >
        <NestedTableSkeleton
          label={t('insights.stationsSkeleton.loadingEachStationsRuns')}
          headings={stationTableHeadings(TYPICAL_COUNTED)}
          rows={stations}
          rowClassName="py-2"
        />
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
