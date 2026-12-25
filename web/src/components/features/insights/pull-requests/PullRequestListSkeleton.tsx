import { InsightsTableSkeleton } from '@/components/features/insights/InsightsTableSkeleton';
import { t } from '@/lib/i18n';

const HEADERS = [
  t('insights.pullRequestListSkeleton.pullRequest'),
  t('insights.pullRequestListSkeleton.repository'),
  t('insights.pullRequestListSkeleton.writtenBy'),
  t('insights.pullRequestListSkeleton.type'),
  t('insights.pullRequestListSkeleton.state'),
  t('insights.pullRequestListSkeleton.opened'),
  t('insights.pullRequestListSkeleton.toMerge'),
  t('insights.pullRequestListSkeleton.inReview'),
  t('insights.pullRequestListSkeleton.rounds'),
  t('insights.pullRequestListSkeleton.comments'),
  t('insights.pullRequestListSkeleton.size'),
  t('insights.pullRequestListSkeleton.cost'),
];

export function PullRequestListSkeleton() {
  return (
    <InsightsTableSkeleton
      label={t('insights.pullRequestListSkeleton.loadingThePullRequestList')}
      headers={HEADERS}
      rows={8}
    />
  );
}
