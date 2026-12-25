import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { SpotlightShareChart } from '@/components/features/insights/pull-requests/SpotlightShareChart';
import { SpotlightShareTable } from '@/components/features/insights/pull-requests/SpotlightShareTable';
import { t } from '@/lib/i18n';
import { formatCount, formatShare } from '@/lib/insights';
import {
  type InsightsPullRequests,
  mergedPullRequestsFilter,
  WEEK_BY_WEEK_NOTE,
} from '@/lib/insights-pull-requests';

type SpotlightShareProps = {
  spotlightShare: InsightsPullRequests['spotlightShare'];
};

export function SpotlightShare({ spotlightShare }: SpotlightShareProps) {
  const drill = (filter: Parameters<typeof mergedPullRequestsFilter>[0]) => ({
    tab: 'productivity' as const,
    filter: mergedPullRequestsFilter(filter),
  });

  return (
    <div className="flex flex-col gap-10">
      <InsightsTiles label={t('insights.spotlightShare.mergedPullRequests')}>
        <InsightsTile
          label={t('insights.spotlightShare.allPRsMerged')}
          value={formatCount(spotlightShare.merged)}
          detail={t('insights.spotlightShare.inTheTeamsRepositories')}
          drill={drill({})}
        />
        <InsightsTile
          label={t('insights.spotlightShare.madeBySpotlight')}
          value={formatCount(spotlightShare.authored)}
          drill={drill({ author: 'spotlight' })}
        />
        <InsightsTile
          label={t('insights.spotlightShare.reviewedBySpotlight')}
          value={formatCount(spotlightShare.reviewed)}
          tooltip={t('insights.spotlightShare.othersPullRequestsWithA')}
          drill={drill({ author: 'reviewed' })}
        />
        <InsightsTile
          label={t('insights.spotlightShare.spotlightsShare')}
          value={formatShare(spotlightShare.rate)}
          tooltip={t('insights.spotlightShare.shareOfAllMergedPull')}
        />
      </InsightsTiles>

      <InsightsCard
        flat
        title={t('insights.spotlightShare.weekByWeek')}
        description={WEEK_BY_WEEK_NOTE}
        table={
          <SpotlightShareTable weeks={spotlightShare.weeks} repository={null} />
        }
      >
        <SpotlightShareChart weeks={spotlightShare.weeks} />
      </InsightsCard>
    </div>
  );
}
