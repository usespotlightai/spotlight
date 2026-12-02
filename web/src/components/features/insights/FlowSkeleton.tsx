import { WAIT_SERIES } from '@/components/features/insights/chart-series';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTileSkeleton } from '@/components/features/insights/InsightsTileSkeleton';
import { ChartLegend } from '@/components/features/insights/shipping/ChartLegend';
import { WAIT_ROW_HEIGHT } from '@/components/features/insights/StationWaits';
import { TileGroup } from '@/components/features/insights/TileGroup';
import { ChartSkeleton } from '@/components/shared/skeleton/ChartSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { DELIVERY_NOTE, DELIVERY_SCOPE, WAITS_NOTE } from '@/lib/insights';

const DELIVERY = ['PRs opened', 'First human reviews', 'PRs merged'];

const LEGEND = WAIT_SERIES.map(({ label, fill }) => ({ label, color: fill }));

export function FlowSkeleton({ stations }: { stations: number }) {
  return (
    <LoadingStatus label="Loading the flow" className="flex flex-col gap-10">
      <InsightsCardSkeleton
        flat
        switchable
        title="Where tasks wait"
        description={WAITS_NOTE}
      >
        <figure className="flex flex-col gap-1">
          <ChartLegend entries={LEGEND} />
          <ChartSkeleton height={stations * WAIT_ROW_HEIGHT + 16} />
        </figure>
      </InsightsCardSkeleton>

      <TileGroup
        title="Past the last station"
        aside={DELIVERY_SCOPE}
        tooltip={DELIVERY_NOTE}
      >
        {DELIVERY.map((label) => (
          <InsightsTileSkeleton key={label} label={label} delta detail />
        ))}
      </TileGroup>
    </LoadingStatus>
  );
}
