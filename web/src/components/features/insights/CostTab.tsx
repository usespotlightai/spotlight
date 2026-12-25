import { CacheUse } from '@/components/features/insights/CacheUse';
import { CostSankey } from '@/components/features/insights/CostSankey';
import { CostSkeleton } from '@/components/features/insights/CostSkeleton';
import { CostSlices } from '@/components/features/insights/CostSlices';
import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { NoRuns } from '@/components/features/insights/NoRuns';
import {
  OVERVIEW_LAYOUT,
  PAIR_GRID,
} from '@/components/features/insights/overview-layout';
import { SpendByPurpose } from '@/components/features/insights/SpendByPurpose';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useInsightsCost } from '@/hooks/api/useInsightsCost';
import { t } from '@/lib/i18n';
import {
  formatCache,
  formatCount,
  formatSpend,
  type InsightsCost,
  type InsightsPeriod,
  type StationNames,
  sankeyOf,
  shownDeltaOf,
  sliceNamer,
  slicesOf,
  whyNoSpend,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';

function CostTiles({ cost }: { cost: InsightsCost }) {
  const { cost: breakdown, spendChange } = cost;
  const { spend } = breakdown;

  return (
    <InsightsTiles label={t('insights.costTab.spend')}>
      <InsightsTile
        label={t('insights.costTab.spend')}
        value={formatSpend(spend)}
        detail={spend ? undefined : whyNoSpend(breakdown.mixedCurrencies)}
        delta={shownDeltaOf(spendChange)}
        drill={{ tab: 'traces' }}
      />
      {breakdown.runSpend && (
        <InsightsTile
          label={t('insights.costTab.taskRunsAndChats')}
          value={formatSpend(breakdown.runSpend)}
          detail={t('insights.costTab.withoutChangeStacksJudgingReplays')}
        />
      )}
      {breakdown.meteredSpend && breakdown.meteredSpend.amount > 0 && (
        <InsightsTile
          label={t('insights.costTab.toolModels')}
          value={formatSpend(breakdown.meteredSpend)}
          detail={t('insights.costTab.modelsThatToolsCalledPart')}
        />
      )}
      <InsightsTile
        label={t('insights.costTab.cacheShare')}
        value={formatCache(breakdown.cache.cacheRate)}
        detail={t('insights.costTab.ofTokensRead')}
      />
      {breakdown.unpriced > 0 && (
        <InsightsTile
          label={t('insights.costTab.runsWithNoPrice')}
          value={formatCount(breakdown.unpriced)}
          detail={t('insights.costTab.theirHarnessReportsNoCost')}
        />
      )}
    </InsightsTiles>
  );
}

type CostTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

export function CostTab({ slug, teamId, period, names }: CostTabProps) {
  const cost = useInsightsCost(teamId, period);
  const harnesses = useHarnesses();

  if (loading(cost) || loading(harnesses)) {
    return <CostSkeleton />;
  }

  if (failed(cost) || !cost.data) {
    return <InsightsFailed what={t('insights.costTab.theCost')} query={cost} />;
  }

  const { cost: breakdown } = cost.data;
  const { spend } = breakdown;

  if (
    spend === null &&
    breakdown.unpriced === 0 &&
    !breakdown.mixedCurrencies
  ) {
    return (
      <NoRuns slug={slug} teamId={teamId} period={period}>
        {t('insights.costTab.costByHarnessModelStation')}
      </NoRuns>
    );
  }

  const named = sliceNamer(names, harnesses.data);

  return (
    <div className={OVERVIEW_LAYOUT}>
      <CostTiles cost={cost.data} />

      {spend && (
        <>
          <SpendByPurpose
            purposes={breakdown.byPurpose}
            currency={spend.currency}
          />
          <CostSankey
            shown={sankeyOf(breakdown.nodes, breakdown.links, named)}
            currency={spend.currency}
          />
        </>
      )}

      <div className={PAIR_GRID}>
        {spend ? (
          <CostSlices
            slicesOf={(dimension) => slicesOf(breakdown, dimension)}
            currency={spend.currency}
            named={named}
          />
        ) : (
          <span aria-hidden />
        )}
        <CacheUse
          slug={slug}
          teamId={teamId}
          stations={breakdown.cacheByStation}
          names={names}
        />
      </div>
    </div>
  );
}
