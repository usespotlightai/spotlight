import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { OUTPUT_CHART_HEIGHT } from '@/components/features/insights/OutputAgainstCost';
import { OutputLegend } from '@/components/features/insights/OutputLegend';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { ChartSkeleton } from '@/components/shared/skeleton/ChartSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import {
  OUTPUT_NOTE,
  STATIONS_WORTH_IMPROVING_HEADINGS,
  STATIONS_WORTH_IMPROVING_NOTE,
} from '@/lib/insights';
import type { TileBones } from '@/lib/insights-tiles';

const TILES: readonly TileBones[] = [
  {
    label: t('insights.overviewSkeleton.spend'),
    wide: true,
    delta: true,
    detail: true,
    trend: true,
  },
  {
    label: t('insights.overviewSkeleton.pRsMerged'),
    delta: true,
    detail: true,
    trend: true,
  },
  { label: t('insights.overviewSkeleton.mergeRate'), delta: true },
  {
    label: t('insights.overviewSkeleton.costPerMergedPR'),
    wide: true,
    delta: true,
  },
  {
    label: t('insights.overviewSkeleton.taskToMerge'),
    delta: true,
    detail: true,
  },
  {
    label: t('insights.overviewSkeleton.actionsPerTask'),
    delta: true,
    detail: true,
  },
  { label: t('insights.overviewSkeleton.activePeople'), delta: true },
];

export function OverviewSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.overviewSkeleton.loadingTheOverview')}
      className={OVERVIEW_LAYOUT}
    >
      <InsightsTilesSkeleton
        label={t('insights.overviewSkeleton.headlineNumbers')}
        tiles={TILES}
      />

      <InsightsCardSkeleton
        switchable
        flat
        title={t('insights.overviewSkeleton.outputAgainstCost')}
        description={OUTPUT_NOTE}
      >
        <figure className="flex flex-col gap-1">
          <OutputLegend priced changed={false} />
          <ChartSkeleton height={OUTPUT_CHART_HEIGHT} />
          <div className="h-5" />
        </figure>
      </InsightsCardSkeleton>

      <InsightsCardSkeleton
        flat
        title={t('insights.overviewSkeleton.stationsWorthImproving')}
        description={STATIONS_WORTH_IMPROVING_NOTE}
      >
        <NestedTableSkeleton
          label={t(
            'insights.overviewSkeleton.loadingTheStationsWorthImproving',
          )}
          headings={STATIONS_WORTH_IMPROVING_HEADINGS}
          rows={3}
          trailing
          rowClassName="py-2.5"
        />
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
