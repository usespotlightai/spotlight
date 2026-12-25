import { useRef } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsPager } from '@/components/features/insights/InsightsPager';
import { PullRequestFilters } from '@/components/features/insights/pull-requests/PullRequestFilters';
import { PullRequestListSkeleton } from '@/components/features/insights/pull-requests/PullRequestListSkeleton';
import { PullRequestsTable } from '@/components/features/insights/pull-requests/PullRequestsTable';
import { Button } from '@/components/ui/button';
import { useInsightsPullRequestList } from '@/hooks/api/useInsightsPullRequestList';
import { useScrollIntoViewOn } from '@/hooks/useScrollIntoViewOn';
import { t } from '@/lib/i18n';
import { type InsightsView, lastPageOf, pageShownOf } from '@/lib/insights';
import {
  PULL_REQUEST_LIST_NOTE,
  PULL_REQUESTS_LIST_ID,
  pullRequestsNarrowedBy,
} from '@/lib/insights-pull-requests';
import { failed, loading } from '@/lib/query';

type PullRequestListProps = {
  slug: string;
  teamId: string;
  view: InsightsView;
  repositories: readonly string[];
  onView: (view: InsightsView) => void;
};

export function PullRequestList({
  slug,
  teamId,
  view,
  repositories,
  onView,
}: PullRequestListProps) {
  const list = useInsightsPullRequestList(
    teamId,
    view.period,
    view.filter,
    view.page,
  );
  const narrowed = pullRequestsNarrowedBy(view.filter);
  const narrowing = narrowed
    .map((key) => `${key}=${view.filter[key]}`)
    .join('&');
  const here = useRef<HTMLDivElement>(null);

  useScrollIntoViewOn(here, narrowing);

  return (
    <div ref={here} id={PULL_REQUESTS_LIST_ID} className="scroll-mt-4">
      <InsightsCard
        flat
        title={t('insights.pullRequestList.allPullRequests')}
        description={PULL_REQUEST_LIST_NOTE}
        actions={
          <PullRequestFilters
            filter={view.filter}
            repositories={repositories}
            onChange={(filter) => onView({ ...view, filter, page: 1 })}
          />
        }
      >
        <div className="flex flex-col gap-3">
          {loading(list) ? (
            <PullRequestListSkeleton />
          ) : failed(list) || !list.data ? (
            <InsightsFailed
              what={t('insights.pullRequestList.thePullRequests')}
              query={list}
            />
          ) : list.data.total === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8">
              <p className="text-muted-foreground text-sm">
                {narrowed.length > 0
                  ? t('insights.pullRequestList.noPullRequestsMatch')
                  : t('insights.pullRequestList.noPullRequestsInThis')}
              </p>
              {narrowed.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onView({ ...view, filter: {}, page: 1 })}
                >
                  {t('insights.pullRequestList.showEveryPullRequest')}
                </Button>
              )}
            </div>
          ) : (
            <>
              <PullRequestsTable
                slug={slug}
                teamId={teamId}
                pullRequests={list.data.pullRequests}
              />
              <InsightsPager
                label={t('insights.pullRequestList.pagesOfPullRequests')}
                shown={pageShownOf(
                  list.data,
                  t('insights.pullRequestList.noPullRequests'),
                )}
                page={list.data.page}
                lastPage={lastPageOf(list.data)}
                onPage={(page) => onView({ ...view, page })}
              />
            </>
          )}
        </div>
      </InsightsCard>
    </div>
  );
}
