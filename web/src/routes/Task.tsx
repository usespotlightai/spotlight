import { useParams } from 'react-router';

import { TaskCouldNotLoad } from '@/components/features/board/task/TaskCouldNotLoad';
import { TaskPage } from '@/components/features/board/task/TaskPage';
import { TaskSkeleton } from '@/components/features/board/task/TaskSkeleton';
import { NotFound } from '@/components/shared/NotFound';
import { useLines } from '@/hooks/api/useLines';
import { useTask } from '@/hooks/api/useTasks';
import { useTaskTrail } from '@/hooks/useTaskTrail';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';
import { teamPath } from '@/lib/team';
import { TrailContext, useTrail } from '@/lib/trail';

export function Task() {
  const { slug, teamId, taskId } = useParams();
  const lines = useLines(teamId);
  const found = useTask(teamId, taskId);

  const task = found.data;
  const line = lines.data?.find((candidate) =>
    candidate.stations.some((station) => station.id === task?.stationId),
  );
  const { trail, forward } = useTrail(
    useTaskTrail({ slug, teamId, line, title: task?.title }),
  );

  if (failed(found) && !notFound(found.error)) {
    return (
      <TaskCouldNotLoad
        known={trail.slice(0, -1)}
        retrying={found.isFetching}
        onRetry={() => void found.refetch()}
      />
    );
  }

  if (loading(found) || loading(lines)) {
    return <TaskSkeleton known={trail.slice(0, -1)} />;
  }

  if (!task) {
    return (
      <NotFound
        title={t('pages.task.notFoundTitle')}
        to={teamPath(slug ?? '', teamId ?? '')}
      >
        {t('pages.task.notFoundDescription')}
      </NotFound>
    );
  }

  return (
    <TrailContext value={forward}>
      <TaskPage
        slug={slug}
        teamId={teamId}
        task={task}
        line={line}
        trail={trail}
      />
    </TrailContext>
  );
}
