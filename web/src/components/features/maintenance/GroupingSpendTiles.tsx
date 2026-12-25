import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { useGroupingSpend } from '@/hooks/api/useMaintenance';
import { formatMonth } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import {
  capOf,
  GROUPING_SPEND_TILES,
  spendOf,
  unpricedOf,
} from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

const TITLE = t('maintenance.groupingSpendTiles.groupingSpend');

const ASIDE = t('maintenance.groupingSpendTiles.forTheTeamAllLines');

const LABEL = t('maintenance.groupingSpendTiles.groupingSpendOfTheTeam');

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
          what={t('maintenance.groupingSpendTiles.theGroupingSpend')}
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
          label={t('maintenance.groupingSpendTiles.spentThisMonth')}
          value={spendOf(spend)}
          detail={t('maintenance.groupingSpendTiles.onEveryLineOfThe', {
            month: formatMonth(spend.month),
          })}
          tooltip={[
            t('maintenance.groupingSpendTiles.spotlightGroupsCorrectionsWithA'),
            unpricedOf(spend),
          ]
            .filter((each) => each !== undefined)
            .join(' ')}
        />
        <InsightsTile
          label={t('maintenance.groupingSpendTiles.monthlyCap')}
          value={capOf(spend)}
          detail={t('maintenance.groupingSpendTiles.oneCapForTheTeam')}
          tooltip={t('maintenance.groupingSpendTiles.whenTheSpendReachesThe')}
        />
      </InsightsTiles>
    </InsightsSection>
  );
}
