import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { formatCount, formatShare } from '@/lib/insights';
import {
  BY_REPOSITORY_NOTE,
  mergedPullRequestsFilter,
  type RepositorySpotlightShare as Repository,
  type WeekShare,
  weekFilter,
} from '@/lib/insights-pull-requests';

type RepositorySpotlightShareProps = {
  weeks: readonly string[];
  repositories: readonly Repository[];
};

const weekCell = (repository: Repository, week: WeekShare | undefined) =>
  week && week.merged > 0 ? (
    <WithTooltip
      tooltip={t(
        'insights.repositorySpotlightShare.madeOrReviewedBySpotlight',
        {
          spotlight: week.spotlight,
          merged: week.merged,
        },
      )}
    >
      <InsightsLink
        tab="productivity"
        filter={weekFilter(week.week, repository.repository)}
      >
        {formatShare(week.rate)}
      </InsightsLink>
    </WithTooltip>
  ) : (
    '–'
  );

export function RepositorySpotlightShare({
  weeks,
  repositories,
}: RepositorySpotlightShareProps) {
  const columns: InsightsColumn<Repository>[] = [
    {
      id: 'repository',
      header: t('insights.repositorySpotlightShare.repository'),
      cell: (repository) => repository.repository,
    },
    ...weeks.map((week): InsightsColumn<Repository> => ({
      id: week,
      header: formatDay(week),
      numeric: true,
      cell: (repository) =>
        weekCell(
          repository,
          repository.weeks.find((each) => each.week === week),
        ),
    })),
    {
      id: 'merged',
      header: t('insights.repositorySpotlightShare.merged'),
      numeric: true,
      cell: (repository) =>
        repository.merged > 0 ? (
          <InsightsLink
            tab="productivity"
            filter={mergedPullRequestsFilter({
              repository: repository.repository,
            })}
          >
            {formatCount(repository.merged)}
          </InsightsLink>
        ) : (
          formatCount(0)
        ),
    },
    {
      id: 'share',
      header: t('insights.repositorySpotlightShare.share'),
      numeric: true,
      cell: (repository) => formatShare(repository.rate),
    },
  ];

  return (
    <InsightsCard
      flat
      tableOnly
      scrolls
      title={t('insights.repositorySpotlightShare.byRepository')}
      description={BY_REPOSITORY_NOTE}
    >
      <InsightsTable
        label={t(
          'insights.repositorySpotlightShare.spotlightsShareByRepositoryAnd',
        )}
        columns={columns}
        rows={repositories}
        rowKey={(repository) => repository.repository}
      />
    </InsightsCard>
  );
}
