import type { ReactNode } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { SpreadShown } from '@/components/features/insights/SpreadShown';
import { t } from '@/lib/i18n';
import {
  formatCount,
  formatMedian,
  formatShare,
  formatTail,
} from '@/lib/insights';
import {
  AGAINST_PEOPLE_NOTE,
  formatMean,
  type GroupMeasures,
  groupFilter,
  type InsightsPullRequests,
  type PullRequestFilter,
} from '@/lib/insights-pull-requests';

type Measure = {
  readonly id: string;
  readonly label: string;
  readonly render: (measures: GroupMeasures) => string;
  readonly tail?: (measures: GroupMeasures) => string | null;
  readonly narrowed?: PullRequestFilter;
};

const MEASURES: readonly Measure[] = [
  {
    id: 'merged',
    label: t('insights.spotlightAgainstPeople.merged'),
    render: (measures) => formatCount(measures.merged),
  },
  {
    id: 'to-merge',
    label: t('insights.spotlightAgainstPeople.timeToMerge'),
    render: (measures) => formatMedian(measures.toMerge),
    tail: (measures) => formatTail(measures.toMerge),
  },
  {
    id: 'in-review',
    label: t('insights.spotlightAgainstPeople.timeInReview'),
    render: (measures) => formatMedian(measures.inReview),
    tail: (measures) => formatTail(measures.inReview),
  },
  {
    id: 'rounds',
    label: t('insights.spotlightAgainstPeople.reviewRounds'),
    render: (measures) => formatMean(measures.meanRounds),
  },
  {
    id: 'comments',
    label: t('insights.spotlightAgainstPeople.reviewComments'),
    render: (measures) => formatMean(measures.meanComments),
  },
  {
    id: 'reverted',
    label: t('insights.spotlightAgainstPeople.revertRate'),
    render: (measures) => formatShare(measures.revertRate),
    narrowed: { reverted: 'true' },
  },
];

type SpotlightAgainstPeopleProps = {
  comparison: InsightsPullRequests['comparison'];
};

export function SpotlightAgainstPeople({
  comparison,
}: SpotlightAgainstPeopleProps) {
  const cell =
    (author: 'spotlight' | 'people') =>
    (measure: Measure): ReactNode => {
      const measures = comparison[author];
      const shown =
        measures.merged > 0 ? (
          <InsightsLink
            tab="productivity"
            filter={groupFilter(
              author,
              comparison.repositories,
              measure.narrowed,
            )}
          >
            {measure.render(measures)}
          </InsightsLink>
        ) : (
          measure.render(measures)
        );

      return (
        <SpreadShown tail={measure.tail?.(measures) ?? null}>
          {shown}
        </SpreadShown>
      );
    };

  const columns: InsightsColumn<Measure>[] = [
    {
      id: 'measure',
      header: t('insights.spotlightAgainstPeople.mergedPullRequests'),
      cell: (m) => m.label,
    },
    {
      id: 'spotlight',
      header: t('insights.spotlightAgainstPeople.spotlight'),
      numeric: true,
      cell: cell('spotlight'),
    },
    {
      id: 'people',
      header: t('insights.spotlightAgainstPeople.people'),
      numeric: true,
      cell: cell('people'),
    },
  ];

  return (
    <InsightsCard
      flat
      tableOnly
      scrolls
      title={t('insights.spotlightAgainstPeople.spotlightAgainstPeople')}
      description={
        comparison.repositories.length > 0
          ? `${AGAINST_PEOPLE_NOTE} ${t('insights.spotlightAgainstPeople.repositoriesSpotlightMergedInto', { repositories: comparison.repositories.join(', ') })}`
          : t('insights.spotlightAgainstPeople.spotlightMergedNoPullRequests')
      }
    >
      <InsightsTable
        label={t(
          'insights.spotlightAgainstPeople.spotlightsPullRequestsComparedWith',
        )}
        columns={columns}
        rows={MEASURES}
        rowKey={(measure) => measure.id}
      />
    </InsightsCard>
  );
}
