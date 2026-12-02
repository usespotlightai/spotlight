import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { useGroupingSpend } from '@/hooks/api/useMaintenance';
import { formatMonth } from '@/lib/date-format';
import {
  capOf,
  GROUPING_SPEND_TILES,
  spendOf,
  unpricedOf,
} from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

const TITLE = 'Grouping spend';

const ASIDE = 'For the team, all lines';

const LABEL = 'Grouping spend of the team';

export function GroupingSpendTiles({ teamId }: { teamId: string }) {
  const found = useGroupingSpend(teamId);
  const spend = found.data;

  if (loading(found)) {
    return (
      <InsightsSection title={TITLE} aside={ASIDE}>
        <InsightsTilesSkeleton label={LABEL} tiles={GROUPING_SPEND_TILES} />
      </InsightsSection>
    );
  }

  if (failed(found) || !spend) {
    return (
      <InsightsSection title={TITLE} aside={ASIDE}>
        <CouldNotLoad
          what="The grouping spend"
          retrying={found.isFetching}
          onRetry={() => void found.refetch()}
        />
      </InsightsSection>
    );
  }

  return (
    <InsightsSection title={TITLE} aside={ASIDE}>
      <InsightsTiles label={LABEL}>
        <InsightsTile
          label="Spent this month"
          value={spendOf(spend)}
          detail={`On every line of the team, ${formatMonth(spend.month)}`}
          tooltip={`Spotlight groups corrections with a model. All lines of the team share this spend.${unpricedOf(spend) ?? ''}`}
        />
        <InsightsTile
          label="Monthly cap"
          value={capOf(spend)}
          detail="One cap for the team"
          tooltip="When the spend reaches the cap, grouping stops on every line of the team until the next month."
        />
      </InsightsTiles>
    </InsightsSection>
  );
}
