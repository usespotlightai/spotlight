import { useState } from 'react';
import { useParams } from 'react-router';

import { Board } from '@/components/features/board/Board';
import { BoardSkeleton } from '@/components/features/board/BoardSkeleton';
import { CompletedTasksMore } from '@/components/features/board/CompletedTasksMore';
import { AddTaskDialog } from '@/components/features/board/task/AddTaskDialog';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { NotFound } from '@/components/shared/NotFound';
import { PageNotice } from '@/components/shared/PageNotice';
import { SegmentedTabs } from '@/components/shared/SegmentedTabs';
import { TrailSkeleton } from '@/components/shared/skeleton/TrailSkeleton';
import { Breadcrumbs } from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { useLines } from '@/hooks/api/useLines';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useBoardTasks } from '@/hooks/useBoardTasks';
import { useBoardView } from '@/hooks/useBoardView';
import { useCreateTaskKey } from '@/hooks/useCreateTaskKey';
import { BOARD_VIEWS, type BoardView } from '@/lib/board';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, type Loadable, loading } from '@/lib/query';
import { teamPath } from '@/lib/team';
import { teamCrumb } from '@/lib/team-crumb';
import { TrailContext, useTrail } from '@/lib/trail';

const listLoading = (
  view: BoardView,
  tasks: Loadable,
  completed: Loadable,
): boolean => loading(tasks) || (view === 'completed' && loading(completed));

export function LineBoard() {
  const { slug, teamId, lineId } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const lines = useLines(teamId);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [view, showView] = useBoardView(lineId);
  const [adding, setAdding] = useState<string | null>(null);
  const { tasks, completed, shown } = useBoardTasks(teamId, lineId, view);

  const line = lines.data?.find((candidate) => candidate.id === lineId);
  const team = workspace?.teams.find((candidate) => candidate.id === teamId);
  useCreateTaskKey(line, setAdding);

  const { trail, forward } = useTrail([
    ...(team && nonEmpty(slug) ? [teamCrumb(slug, team)] : []),
    { label: line?.name ?? '' },
  ]);

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  if (failed(lines)) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('pages.lineBoard.lineLoadErrorSubject')}
          retrying={lines.isFetching}
          onRetry={() => void lines.refetch()}
        />
      </PageNotice>
    );
  }

  if (failed(tasks)) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('pages.lineBoard.tasksLoadErrorSubject')}
          retrying={tasks.isFetching}
          onRetry={() => void tasks.refetch()}
        />
      </PageNotice>
    );
  }

  if (!loading(lines) && !line) {
    return (
      <NotFound
        title={t('pages.lineBoard.notFoundTitle')}
        to={teamPath(slug, teamId)}
      >
        {t('pages.lineBoard.notFoundDescription')}
      </NotFound>
    );
  }

  return (
    <TrailContext value={forward}>
      <PageHeader
        title={
          line ? (
            <Breadcrumbs segments={trail} />
          ) : (
            <TrailSkeleton known={trail.slice(0, -1)} />
          )
        }
      />

      <SegmentedTabs
        views={BOARD_VIEWS}
        current={view}
        onChange={(next) => {
          showView(next);
          setSelected([]);
        }}
      />

      {!line || listLoading(view, tasks, completed) ? (
        <BoardSkeleton />
      ) : (
        <Board
          slug={slug}
          teamId={teamId}
          line={line}
          tasks={shown}
          view={view}
          selected={selected}
          onSelectedChange={setSelected}
          onAddTask={setAdding}
          after={
            view === 'completed' && <CompletedTasksMore list={completed} />
          }
        />
      )}

      {line && (
        <AddTaskDialog
          slug={slug}
          teamId={teamId}
          line={line}
          stationId={adding}
          onClose={() => setAdding(null)}
        />
      )}
    </TrailContext>
  );
}
