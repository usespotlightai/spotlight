import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { NoRuns } from '@/components/features/insights/NoRuns';
import { OutputAgainstCost } from '@/components/features/insights/OutputAgainstCost';
import {
  OVERVIEW_LAYOUT,
  SEVEN_TILES,
} from '@/components/features/insights/overview-layout';
import { OverviewSkeleton } from '@/components/features/insights/OverviewSkeleton';
import { SpendByPurpose } from '@/components/features/insights/SpendByPurpose';
import { WorthImprovingList } from '@/components/features/insights/WorthImprovingList';
import { useInsightsOverview } from '@/hooks/api/useInsightsOverview';
import { t } from '@/lib/i18n';
import {
  headlineTiles,
  type InsightsPeriod,
  type StationNames,
  whyNoSpend,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';

type OverviewTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

export function OverviewTab({ slug, teamId, period, names }: OverviewTabProps) {
  const overview = useInsightsOverview(teamId, period);

  if (loading(overview)) {
    return <OverviewSkeleton />;
  }

  if (failed(overview) || !overview.data) {
    return (
      <InsightsFailed
        what={t('insights.overviewTab.theOverview')}
        query={overview}
      />
    );
  }

  const {
    headline,
    changes,
    output,
    outputCurrency,
    outputMixedCurrencies,
    spendByPurpose,
    worthImproving,
    leftOut,
  } = overview.data;

  if (headline.runs === 0 && headline.mergedPullRequests === 0) {
    return (
      <NoRuns slug={slug} teamId={teamId} period={period}>
        {t('insights.overviewTab.costAndDeliveryShowHere')}
      </NoRuns>
    );
  }

  const trends: Record<string, (number | null)[]> = {
    spend: output.map((day) => day.spend?.amount ?? null),
    merged: output.map((day) => day.merged),
  };

  return (
    <div className={OVERVIEW_LAYOUT}>
      <InsightsTiles
        label={t('insights.overviewTab.headlineNumbers')}
        className={SEVEN_TILES}
      >
        {headlineTiles(headline, changes, spendByPurpose).map((tile) => (
          <InsightsTile
            key={tile.id}
            label={tile.label}
            value={tile.value}
            detail={tile.detail}
            tooltip={tile.tooltip}
            delta={tile.delta}
            drill={tile.drill}
            trend={trends[tile.id]}
          />
        ))}
      </InsightsTiles>

      <OutputAgainstCost
        slug={slug}
        teamId={teamId}
        days={output}
        currency={outputCurrency}
        noSpend={whyNoSpend(outputMixedCurrencies)}
        names={names}
      />

      {headline.spend && (
        <SpendByPurpose
          purposes={spendByPurpose}
          currency={headline.spend.currency}
        />
      )}

      <WorthImprovingList
        slug={slug}
        teamId={teamId}
        stations={worthImproving}
        leftOut={leftOut}
        names={names}
      />
    </div>
  );
}
