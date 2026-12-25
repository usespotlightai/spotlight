import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import {
  formatRounds,
  groupFilter,
  REVIEW_DEPTH_NOTE,
  type RoundsShare,
} from '@/lib/insights-pull-requests';

type ReviewDepthProps = {
  depth: readonly RoundsShare[];
  repositories: readonly string[];
};

export function ReviewDepth({ depth, repositories }: ReviewDepthProps) {
  const counted = (share: RoundsShare, author: 'spotlight' | 'people') =>
    share[author] > 0 ? (
      <InsightsLink
        tab="productivity"
        filter={groupFilter(author, repositories, { rounds: share.rounds })}
      >
        {formatCount(share[author])}
      </InsightsLink>
    ) : (
      formatCount(0)
    );

  const columns: InsightsColumn<RoundsShare>[] = [
    {
      id: 'rounds',
      header: t('insights.reviewDepth.reviewRounds'),
      cell: (share) => formatRounds(share.rounds),
    },
    {
      id: 'spotlight',
      header: t('insights.reviewDepth.spotlight'),
      numeric: true,
      cell: (share) => counted(share, 'spotlight'),
    },
    {
      id: 'people',
      header: t('insights.reviewDepth.people'),
      numeric: true,
      cell: (share) => counted(share, 'people'),
    },
  ];

  return (
    <InsightsCard
      flat
      tableOnly
      scrolls
      title={t('insights.reviewDepth.reviewDepth')}
      description={REVIEW_DEPTH_NOTE}
    >
      <InsightsTable
        label={t('insights.reviewDepth.mergedPullRequestsByReview')}
        columns={columns}
        rows={depth}
        rowKey={(share) => share.rounds}
      />
    </InsightsCard>
  );
}
