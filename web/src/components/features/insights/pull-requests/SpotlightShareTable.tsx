import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { formatCount, formatShare } from '@/lib/insights';
import { type WeekShare, weekFilter } from '@/lib/insights-pull-requests';

type SpotlightShareTableProps = {
  weeks: readonly WeekShare[];
  repository: string | null;
};

export function SpotlightShareTable({
  weeks,
  repository,
}: SpotlightShareTableProps) {
  const counted = (
    week: WeekShare,
    count: number,
    author?: 'spotlight' | 'reviewed' | 'bots',
  ) =>
    count > 0 ? (
      <InsightsLink
        tab="productivity"
        filter={weekFilter(week.week, repository, author)}
      >
        {formatCount(count)}
      </InsightsLink>
    ) : (
      formatCount(count)
    );

  const columns: InsightsColumn<WeekShare>[] = [
    {
      id: 'week',
      header: t('insights.spotlightShareTable.weekOf'),
      cell: (week) => formatDay(week.week),
    },
    {
      id: 'merged',
      header: t('insights.spotlightShareTable.merged'),
      numeric: true,
      cell: (week) => counted(week, week.merged),
    },
    {
      id: 'authored',
      header: t('insights.spotlightShareTable.madeBySpotlight'),
      numeric: true,
      cell: (week) => counted(week, week.authored, 'spotlight'),
    },
    {
      id: 'reviewed',
      header: t('insights.spotlightShareTable.reviewedBySpotlight'),
      numeric: true,
      cell: (week) => counted(week, week.reviewed, 'reviewed'),
    },
    {
      id: 'bots',
      header: t('insights.spotlightShareTable.botsAlone'),
      numeric: true,
      cell: (week) => counted(week, week.bots, 'bots'),
    },
    {
      id: 'share',
      header: t('insights.spotlightShareTable.share'),
      numeric: true,
      cell: (week) => formatShare(week.rate),
    },
  ];

  return (
    <InsightsTable
      label={t('insights.spotlightShareTable.mergedPullRequestsByWeek')}
      columns={columns}
      rows={weeks}
      rowKey={(week) => week.week}
    />
  );
}
