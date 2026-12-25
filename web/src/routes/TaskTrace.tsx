import { Activity } from 'lucide-react';
import { useParams } from 'react-router';

import { TraceView } from '@/components/features/trace/view/TraceView';
import { TraceViewSkeleton } from '@/components/features/trace/view/TraceViewSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageNotice } from '@/components/shared/PageNotice';
import { TrailSkeleton } from '@/components/shared/skeleton/TrailSkeleton';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { ButtonLink } from '@/components/ui/button-link';
import { useTask } from '@/hooks/api/useTasks';
import { useTaskTrace } from '@/hooks/api/useTaskTrace';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { taskPath } from '@/lib/task';
import { teamPath } from '@/lib/team';
import { TrailContext, useTrail } from '@/lib/trail';

export function TaskTrace() {
  const { slug, teamId, taskId } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const found = useTask(teamId, taskId);
  const trace = useTaskTrace(teamId, taskId);

  const task = found.data;
  const team = workspace?.teams.find((candidate) => candidate.id === teamId);

  const base: BreadcrumbSegment[] =
    nonEmpty(slug) && nonEmpty(teamId)
      ? [
          ...(team
            ? [
                {
                  label: team.name,
                  avatar: team.name,
                  to: teamPath(slug, teamId),
                },
              ]
            : []),
          {
            label: task?.title ?? t('pages.taskTrace.task'),
            to: nonEmpty(taskId) ? taskPath(slug, teamId, taskId) : undefined,
          },
          { label: t('pages.taskTrace.title') },
        ]
      : [];
  const { trail, forward } = useTrail(base, 2);

  if (!nonEmpty(slug) || !nonEmpty(teamId) || !nonEmpty(taskId)) {
    return null;
  }

  const title = loading(found) ? (
    <TrailSkeleton known={trail.slice(0, -2)} />
  ) : (
    <Breadcrumbs segments={trail} />
  );

  if (failed(trace)) {
    return (
      <PageNotice title={title}>
        <CouldNotLoad
          what={t('pages.taskTrace.loadErrorSubject')}
          retrying={trace.isFetching}
          onRetry={() => void trace.refetch()}
        />
      </PageNotice>
    );
  }

  if (trace.data?.roots.length === 0) {
    return (
      <TrailContext value={forward}>
        <PageNotice title={title}>
          <EmptyState
            icon={Activity}
            title={t('pages.taskTrace.emptyTitle')}
            action={
              <ButtonLink to={taskPath(slug, teamId, taskId)} variant="outline">
                {t('pages.taskTrace.openTask')}
              </ButtonLink>
            }
          >
            {t('pages.taskTrace.emptyDescription')}
          </EmptyState>
        </PageNotice>
      </TrailContext>
    );
  }

  return (
    <>
      <PageHeader title={title} />

      {loading(trace) && <TraceViewSkeleton />}

      {trace.data && <TraceView trace={trace.data} teamId={teamId} />}
    </>
  );
}
