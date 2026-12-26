import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { TabSection } from '@/components/features/stations/TabSection';
import { t } from '@/lib/i18n';
import type { TileBones } from '@/lib/insights-tiles';
import { type ActivityPeriod, LIVE_CONFIG } from '@/lib/station';
import { OUTCOMES_TITLE, summaryTitleOf } from '@/lib/station-insights';

const tilesOf = (period: ActivityPeriod): readonly TileBones[] => {
  const changed = period !== LIVE_CONFIG;

  return [
    { label: t('stations.summarySkeleton.runs'), delta: changed, trend: true },
    { label: OUTCOMES_TITLE, trend: true },
    {
      label: t('stations.summarySkeleton.cost'),
      delta: changed,
      trend: !changed,
    },
    {
      label: t('stations.summarySkeleton.medianRun'),
      delta: changed,
      trend: !changed,
    },
  ];
};

type SummarySkeletonProps = {
  period: ActivityPeriod;
};

export function SummarySkeleton({ period }: SummarySkeletonProps) {
  const title = summaryTitleOf(period);

  return (
    <TabSection title={title}>
      <InsightsTilesSkeleton label={title} tiles={tilesOf(period)} />
    </TabSection>
  );
}
