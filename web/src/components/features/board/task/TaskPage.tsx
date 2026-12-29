import { useNavigate } from 'react-router';

import { TaskActions } from '@/components/features/board/task/TaskActions';
import { TASK_LAYOUT } from '@/components/features/board/task/TaskLayout';
import { TaskProperties } from '@/components/features/board/task/TaskProperties';
import { OnHoldPill } from '@/components/features/hold/OnHoldPill';
import { TaskActivity } from '@/components/features/runs/TaskActivity';
import { AttachmentTiles } from '@/components/shared/attachment/AttachmentTiles';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { PageTitle } from '@/components/shared/PageTitle';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDeleteTask } from '@/hooks/api/useDeleteTask';
import type { LineResponseDto } from '@/lib/api';
import { holdPathOf } from '@/lib/hold';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { type Task, taskUrl } from '@/lib/task';
import { linePath, teamPath } from '@/lib/team';

type TaskPageProps = {
  slug?: string;
  teamId?: string;
  task: Task;
  line?: LineResponseDto;
  trail: readonly BreadcrumbSegment[];
};

export function TaskPage({ slug, teamId, task, line, trail }: TaskPageProps) {
  const deleteTask = useDeleteTask();
  const navigate = useNavigate();
  const hold = task.hold;
  const link = taskUrl(
    window.location.origin,
    slug,
    teamId,
    task.id,
    window.location.pathname,
  );
  const station = line?.stations.find((each) => each.id === task.stationId);

  const remove = () => {
    if (!nonEmpty(teamId)) {
      return;
    }

    deleteTask.mutate(
      { teamId, taskId: task.id },
      {
        onSuccess: () =>
          void navigate(
            nonEmpty(slug) && line
              ? linePath(slug, teamId, line.id)
              : teamPath(slug ?? '', teamId),
          ),
      },
    );
  };

  return (
    <>
      <PageHeader
        title={<Breadcrumbs segments={trail} />}
        heading={false}
        trailing={
          <TaskActions
            title={task.title}
            href={link}
            running={task.progress === 'in-progress'}
            startsOver={
              task.startsOver && nonEmpty(teamId) && station
                ? { teamId, taskId: task.id, station: station.name }
                : null
            }
            onDelete={remove}
          />
        }
        actions={
          hold && (
            <OnHoldPill
              hold={hold}
              to={
                nonEmpty(slug) && nonEmpty(teamId)
                  ? holdPathOf(slug, teamId, hold)
                  : undefined
              }
            />
          )
        }
      />

      <ScrollArea className="min-h-0 flex-1" contentClassName="min-h-full">
        <div className={TASK_LAYOUT}>
          <div className="flex min-w-0 flex-col gap-3">
            <PageTitle>{task.title}</PageTitle>

            {nonEmpty(task.description) ? (
              <MarkdownEditor
                readOnly
                initialValue={task.description}
                placeholder={''}
                ariaLabel={t('board.taskPage.description')}
                className="border-none bg-transparent p-0"
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                {t('board.taskPage.noDescription')}
              </p>
            )}

            <AttachmentTiles attachments={task.attachments} />
          </div>

          <TaskProperties slug={slug} teamId={teamId} task={task} line={line} />

          <div className="min-w-0 pt-4">
            <TaskActivity
              slug={slug}
              teamId={teamId}
              taskId={task.id}
              hold={task.hold}
              yourMessage={task.yourMessage}
              assignee={task.assignee?.name}
            />
          </div>
        </div>
      </ScrollArea>
    </>
  );
}
