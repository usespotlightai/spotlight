import {
  AUTHOR_SERIES,
  SPOTLIGHT_SHARE_SERIES,
} from '@/components/features/insights/chart-series';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTableSkeleton } from '@/components/features/insights/InsightsTableSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { PAIR_GRID } from '@/components/features/insights/overview-layout';
import { PullRequestFilters } from '@/components/features/insights/pull-requests/PullRequestFilters';
import { PullRequestListSkeleton } from '@/components/features/insights/pull-requests/PullRequestListSkeleton';
import { ChartLegend } from '@/components/features/insights/shipping/ChartLegend';
import { StackedRowsSkeleton } from '@/components/features/insights/StackedRowsSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';
import type { InsightsView } from '@/lib/insights';
import {
  AGAINST_PEOPLE_NOTE,
  BY_REPOSITORY_NOTE,
  PULL_REQUEST_LIST_NOTE,
  REVIEW_DEPTH_NOTE,
  TYPES_NOTE,
  WEEK_BY_WEEK_NOTE,
} from '@/lib/insights-pull-requests';
import type { TileBones } from '@/lib/insights-tiles';

const TILES: readonly TileBones[] = [
  {
    label: t('insights.pullRequestsSkeleton.allPRsMerged'),
    detail: t('insights.pullRequestsSkeleton.inTheTeamsRepositories'),
  },
  { label: t('insights.pullRequestsSkeleton.madeBySpotlight') },
  {
    label: t('insights.pullRequestsSkeleton.reviewedBySpotlight'),
    detail: t('insights.pullRequestsSkeleton.othersPullRequestsWithA'),
  },
  {
    label: t('insights.pullRequestsSkeleton.spotlightsShare'),
    detail: t('insights.pullRequestsSkeleton.shareOfAllMergedPull'),
  },
];

const SPOTLIGHT_SHARE_LEGEND = SPOTLIGHT_SHARE_SERIES.map(
  ({ label, fill }) => ({
    label,
    color: fill,
  }),
);

const AUTHORS = [
  t('insights.pullRequestsSkeleton.spotlight'),
  t('insights.pullRequestsSkeleton.people'),
];

type PullRequestsSkeletonProps = {
  view: InsightsView;
  onView: (view: InsightsView) => void;
};

const TYPE_ROWS = ['w-full', 'w-3/5', 'w-2/5', 'w-1/3', 'w-1/4', 'w-1/5'];

export function PullRequestsSkeleton({
  view,
  onView,
}: PullRequestsSkeletonProps) {
  return (
    <div className="flex flex-col gap-3">
      <LoadingStatus
        label={t('insights.pullRequestsSkeleton.loadingThePullRequests')}
        className="flex flex-col gap-3"
      >
        <InsightsTilesSkeleton
          label={t('insights.pullRequestsSkeleton.mergedPullRequests')}
          tiles={TILES}
        />
        <InsightsCardSkeleton
          flat
          switchable
          title={t('insights.pullRequestsSkeleton.weekByWeek')}
          description={WEEK_BY_WEEK_NOTE}
        >
          <figure className="flex flex-col gap-2">
            <ChartLegend entries={SPOTLIGHT_SHARE_LEGEND} />
            <StackedRowsSkeleton rows={5} />
          </figure>
        </InsightsCardSkeleton>

        <InsightsCardSkeleton
          flat
          tableOnly
          title={t('insights.pullRequestsSkeleton.byRepository')}
          description={BY_REPOSITORY_NOTE}
        >
          <InsightsTableSkeleton
            label={t(
              'insights.pullRequestsSkeleton.loadingTheShareByRepository',
            )}
            headers={[
              t('insights.pullRequestsSkeleton.repository'),
              null,
              null,
              null,
              null,
              t('insights.pullRequestsSkeleton.merged'),
              t('insights.pullRequestsSkeleton.share'),
            ]}
          />
        </InsightsCardSkeleton>

        <InsightsCardSkeleton
          flat
          tableOnly
          title={t('insights.pullRequestsSkeleton.spotlightAgainstPeople')}
          description={AGAINST_PEOPLE_NOTE}
        >
          <InsightsTableSkeleton
            label={t(
              'insights.pullRequestsSkeleton.loadingSpotlightAgainstPeople',
            )}
            headers={[
              t('insights.pullRequestsSkeleton.mergedPullRequests'),
              ...AUTHORS,
            ]}
            rows={6}
          />
        </InsightsCardSkeleton>

        <div className={PAIR_GRID}>
          <InsightsCardSkeleton
            flat
            switchable
            title={t('insights.pullRequestsSkeleton.whatSpotlightShips')}
            description={TYPES_NOTE}
          >
            <figure className="flex flex-col gap-3">
              <ul aria-hidden className="flex flex-col gap-2">
                {TYPE_ROWS.map((width) => (
                  <li key={width} className="flex flex-col gap-1">
                    <SkeletonLine className="w-20 text-sm" />
                    <Skeleton className={`h-1.5 rounded-full ${width}`} />
                  </li>
                ))}
              </ul>
              <ChartLegend entries={AUTHOR_SERIES} />
            </figure>
          </InsightsCardSkeleton>

          <InsightsCardSkeleton
            flat
            tableOnly
            title={t('insights.pullRequestsSkeleton.reviewDepth')}
            description={REVIEW_DEPTH_NOTE}
          >
            <InsightsTableSkeleton
              label={t('insights.pullRequestsSkeleton.loadingTheReviewDepth')}
              headers={[
                t('insights.pullRequestsSkeleton.reviewRounds'),
                ...AUTHORS,
              ]}
              rows={4}
            />
          </InsightsCardSkeleton>
        </div>
      </LoadingStatus>

      <InsightsCardSkeleton
        flat
        title={t('insights.pullRequestsSkeleton.allPullRequests')}
        description={PULL_REQUEST_LIST_NOTE}
        actions={
          <PullRequestFilters
            filter={view.filter}
            repositories={[]}
            onChange={(filter) => onView({ ...view, filter, page: 1 })}
          />
        }
      >
        <PullRequestListSkeleton />
      </InsightsCardSkeleton>
    </div>
  );
}
