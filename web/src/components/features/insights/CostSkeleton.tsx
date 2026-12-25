import { COST_SANKEY_HEIGHT } from '@/components/features/insights/CostSankey';
import { CostSlicesSkeleton } from '@/components/features/insights/CostSlicesSkeleton';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import {
  OVERVIEW_LAYOUT,
  PAIR_GRID,
} from '@/components/features/insights/overview-layout';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { ChartSkeleton } from '@/components/shared/skeleton/ChartSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import { CACHE_HEADINGS, CACHE_NOTE, COST_SANKEY_NOTE } from '@/lib/insights';
import type { TileBones } from '@/lib/insights-tiles';

const TILES: readonly TileBones[] = [
  { label: t('insights.costSkeleton.spend'), wide: true, delta: true },
  {
    label: t('insights.costSkeleton.cacheShare'),
    detail: t('insights.costSkeleton.ofTokensRead'),
  },
];

export function CostSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.costSkeleton.loadingTheCost')}
      className={OVERVIEW_LAYOUT}
    >
      <InsightsTilesSkeleton
        label={t('insights.costSkeleton.spend')}
        tiles={TILES}
      />

      <InsightsCardSkeleton
        switchable
        flat
        title={t('insights.costSkeleton.whereTheSpendGoes')}
        description={COST_SANKEY_NOTE}
      >
        <ChartSkeleton height={COST_SANKEY_HEIGHT} />
      </InsightsCardSkeleton>

      <div className={PAIR_GRID}>
        <CostSlicesSkeleton />
        <InsightsCardSkeleton
          tableOnly
          flat
          title={t('insights.costSkeleton.cacheShareByStation')}
          description={CACHE_NOTE}
        >
          <NestedTableSkeleton
            label={t('insights.costSkeleton.loadingTheCacheShare')}
            headings={CACHE_HEADINGS}
            compact
            rowClassName="py-2"
          />
        </InsightsCardSkeleton>
      </div>
    </LoadingStatus>
  );
}
