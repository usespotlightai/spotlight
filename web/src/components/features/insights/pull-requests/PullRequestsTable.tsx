import { ExternalLink } from 'lucide-react';
import { useRef } from 'react';

import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useElementWidth } from '@/hooks/useElementWidth';
import { t } from '@/lib/i18n';
import { formatCount, formatDurationOrNone, formatSpend } from '@/lib/insights';
import {
  formatAuthor,
  formatSize,
  formatState,
  formatType,
  type InsightsPullRequest,
} from '@/lib/insights-pull-requests';
import { nonEmpty } from '@/lib/non-empty';
import { SKIP_OFF_SCREEN } from '@/lib/off-screen';
import { since } from '@/lib/since';
import { taskPath } from '@/lib/task';
import { cn } from '@/lib/utils';

const ROOMY_WIDTH = 1312;

const REVIEW_COLUMNS: InsightsColumn<InsightsPullRequest>[] = [
  {
    id: 'rounds',
    header: t('insights.pullRequestsTable.rounds'),
    size: 'max-content',
    numeric: true,
    cell: (pullRequest) => formatCount(pullRequest.reviewRounds),
  },
  {
    id: 'comments',
    header: t('insights.pullRequestsTable.comments'),
    size: 'max-content',
    numeric: true,
    cell: (pullRequest) => formatCount(pullRequest.reviewComments),
  },
];

type PullRequestsTableProps = {
  slug: string;
  teamId: string;
  pullRequests: readonly InsightsPullRequest[];
};

export function PullRequestsTable({
  slug,
  teamId,
  pullRequests,
}: PullRequestsTableProps) {
  const frame = useRef<HTMLDivElement>(null);
  const roomy = useElementWidth(frame) >= ROOMY_WIDTH;

  const writtenBy = (pullRequest: InsightsPullRequest) => {
    if (pullRequest.by === 'spotlight' && nonEmpty(pullRequest.taskId)) {
      return (
        <span className="flex min-w-0 items-center gap-2">
          <TrailLink
            to={taskPath(slug, teamId, pullRequest.taskId)}
            className="truncate hover:underline"
          >
            {formatAuthor('spotlight')}
          </TrailLink>
          <InsightsLink
            tab="traces"
            filter={{ taskId: pullRequest.taskId }}
            className="shrink-0 text-muted-foreground"
          >
            {t('insights.pullRequestsTable.runs')}
          </InsightsLink>
        </span>
      );
    }

    const reviewTask = pullRequest.reviewTaskIds[0];
    const author =
      pullRequest.author ?? t('insights.pullRequestsTable.unknownAuthor');

    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate" title={author}>
          {author}
        </span>
        {reviewTask && (
          <TrailLink
            to={taskPath(slug, teamId, reviewTask)}
            className="truncate text-muted-foreground hover:underline"
          >
            {t('insights.pullRequestsTable.spotlightReview')}
          </TrailLink>
        )}
      </span>
    );
  };

  const columns: InsightsColumn<InsightsPullRequest>[] = [
    {
      id: 'pull-request',
      header: t('insights.pullRequestsTable.pullRequest'),
      size: 'minmax(16rem,1fr)',
      cell: (pullRequest) => (
        <a
          href={pullRequest.pullRequest}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-0 items-center gap-1 hover:underline"
          title={pullRequest.title}
        >
          <span className="truncate">{pullRequest.title}</span>
          <span className="shrink-0 text-muted-foreground">
            #{pullRequest.number}
          </span>
          <ExternalLink aria-hidden className="size-3 shrink-0" />
        </a>
      ),
    },
    {
      id: 'repository',
      header: t('insights.pullRequestsTable.repository'),
      size: 'max-content',
      cell: (pullRequest) => pullRequest.repository,
    },
    {
      id: 'by',
      header: t('insights.pullRequestsTable.author'),
      size: 'minmax(0,10rem)',
      cell: writtenBy,
    },
    {
      id: 'type',
      header: t('insights.pullRequestsTable.type'),
      size: 'max-content',
      cell: (pullRequest) => formatType(pullRequest.type),
    },
    {
      id: 'state',
      header: t('insights.pullRequestsTable.state'),
      size: 'max-content',
      cell: (pullRequest) =>
        pullRequest.reverted
          ? t('insights.pullRequestsTable.stateReverted', {
              state: formatState(pullRequest.state),
            })
          : formatState(pullRequest.state),
    },
    {
      id: 'opened',
      header: t('insights.pullRequestsTable.opened'),
      size: 'max-content',
      numeric: true,
      cell: (pullRequest) => since(pullRequest.openedAt),
    },
    {
      id: 'to-merge',
      header: t('insights.pullRequestsTable.timeToMerge'),
      size: 'max-content',
      numeric: true,
      cell: (pullRequest) => formatDurationOrNone(pullRequest.toMergeMs),
    },
    {
      id: 'in-review',
      header: t('insights.pullRequestsTable.timeInReview'),
      size: 'max-content',
      numeric: true,
      cell: (pullRequest) => formatDurationOrNone(pullRequest.inReviewMs),
    },
    ...(roomy ? REVIEW_COLUMNS : []),
    {
      id: 'size',
      header: t('insights.pullRequestsTable.size'),
      size: 'max-content',
      numeric: true,
      cell: formatSize,
    },
    {
      id: 'cost',
      header: t('insights.pullRequestsTable.cost'),
      size: 'max-content',
      numeric: true,
      cell: (pullRequest) =>
        pullRequest.by === 'spotlight' ? formatSpend(pullRequest.spend) : '–',
    },
  ];

  return (
    <div
      ref={frame}
      className={cn('[contain-intrinsic-size:auto_40rem]', SKIP_OFF_SCREEN)}
    >
      <InsightsTable
        key={roomy ? 'roomy' : 'narrow'}
        label={t('insights.pullRequestsTable.label')}
        columns={columns}
        rows={pullRequests}
        rowKey={(pullRequest) => pullRequest.pullRequest}
      />
    </div>
  );
}
