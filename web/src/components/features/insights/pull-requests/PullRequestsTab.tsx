import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { PAIR_GRID } from '@/components/features/insights/overview-layout';
import { NoPullRequests } from '@/components/features/insights/pull-requests/NoPullRequests';
import { PullRequestList } from '@/components/features/insights/pull-requests/PullRequestList';
import { PullRequestsSkeleton } from '@/components/features/insights/pull-requests/PullRequestsSkeleton';
import { PullRequestTypes } from '@/components/features/insights/pull-requests/PullRequestTypes';
import { RepositorySpotlightShare } from '@/components/features/insights/pull-requests/RepositorySpotlightShare';
import { ReviewDepth } from '@/components/features/insights/pull-requests/ReviewDepth';
import { SpotlightAgainstPeople } from '@/components/features/insights/pull-requests/SpotlightAgainstPeople';
import { SpotlightShare } from '@/components/features/insights/pull-requests/SpotlightShare';
import { useInsightsPullRequests } from '@/hooks/api/useInsightsPullRequests';
import { t } from '@/lib/i18n';
import type { InsightsView } from '@/lib/insights';
import { pullRequestsNarrowedBy } from '@/lib/insights-pull-requests';
import { failed, loading } from '@/lib/query';

type PullRequestsTabProps = {
  slug: string;
  teamId: string;
  view: InsightsView;
  onView: (view: InsightsView) => void;
};

export function PullRequestsTab({
  slug,
  teamId,
  view,
  onView,
}: PullRequestsTabProps) {
  const insights = useInsightsPullRequests(teamId, view.period);

  if (loading(insights)) {
    return <PullRequestsSkeleton view={view} onView={onView} />;
  }

  if (failed(insights) || !insights.data) {
    return (
      <InsightsFailed
        what={t('insights.pullRequestsTab.loadErrorSubject')}
        query={insights}
      />
    );
  }

  const { spotlightShare, comparison, types, depth, weeks, total } =
    insights.data;
  const narrowed = pullRequestsNarrowedBy(view.filter).length > 0;

  if (total === 0 && !narrowed && view.page === 1) {
    return <NoPullRequests slug={slug} teamId={teamId} />;
  }

  return (
    <div className="flex flex-col gap-10">
      <SpotlightShare spotlightShare={spotlightShare} />

      <RepositorySpotlightShare
        weeks={weeks}
        repositories={spotlightShare.repositories}
      />

      <SpotlightAgainstPeople comparison={comparison} />

      <div className={PAIR_GRID}>
        <PullRequestTypes types={types} />
        <ReviewDepth depth={depth} repositories={comparison.repositories} />
      </div>

      <PullRequestList
        slug={slug}
        teamId={teamId}
        view={view}
        repositories={spotlightShare.repositories.map(
          (each) => each.repository,
        )}
        onView={onView}
      />
    </div>
  );
}
