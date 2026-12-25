import { useState } from 'react';

import { AssigneePicker } from '@/components/features/board/task/AssigneePicker';
import { BlockedBySection } from '@/components/features/board/task/BlockedBySection';
import { BlocksSection } from '@/components/features/board/task/BlocksSection';
import { RelatedSection } from '@/components/features/board/task/RelatedSection';
import { SendBackDialog } from '@/components/features/board/task/SendBackDialog';
import { StationSelect } from '@/components/features/board/task/StationSelect';
import { StopRunDialog } from '@/components/features/board/task/StopRunDialog';
import {
  TASK_PROPERTIES,
  TASK_PROPERTIES_HEADING,
} from '@/components/features/board/task/TaskLayout';
import { TaskPullRequestLinks } from '@/components/features/board/task/TaskPullRequestLinks';
import { TaskSourceLink } from '@/components/features/board/task/TaskSourceLink';
import { TaskChangesLink } from '@/components/features/changes/TaskChangesLink';
import { OpenInEditorRow } from '@/components/features/editor/OpenInEditorRow';
import { TaskCorrections } from '@/components/features/maintenance/TaskCorrections';
import { TaskMaintenanceLink } from '@/components/features/maintenance/TaskMaintenanceLink';
import { TaskTraceLink } from '@/components/features/trace/TaskTraceLink';
import { useMoveTask } from '@/hooks/api/useMoveTask';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { stopsRun, type Task } from '@/lib/task';

type TaskPropertiesProps = {
  slug?: string;
  teamId?: string;
  task: Task;
  line?: LineResponseDto;
};

export function TaskProperties({
  slug,
  teamId,
  task,
  line,
}: TaskPropertiesProps) {
  const moveTask = useMoveTask();
  const [stopping, setStopping] = useState<string | null>(null);
  const station = line?.stations.find((each) => each.id === task.stationId);
  const stoppingAt = line?.stations.find((each) => each.id === stopping);
  const linked = nonEmpty(slug) && nonEmpty(teamId) ? { slug, teamId } : null;
  const [sendingBackTo, setSendingBackTo] = useState<StationResponseDto | null>(
    null,
  );

  const move = (stationId: string, reason?: string) => {
    if (!nonEmpty(teamId) || !line) {
      return;
    }

    moveTask.mutate({
      teamId,
      lineId: line.id,
      taskId: task.id,
      revision: task.revision,
      stationId,
      afterTaskId: null,
      ...(nonEmpty(reason) ? { reason } : {}),
    });
  };

  return (
    <aside
      aria-label={t('board.taskProperties.properties')}
      className={TASK_PROPERTIES}
    >
      <section className="flex flex-col gap-1.5">
        <h2 className={TASK_PROPERTIES_HEADING}>
          {t('board.taskProperties.properties')}
        </h2>

        {line && station && (
          <StationSelect
            stations={line.stations}
            value={station.id}
            handMoves={task.handMoves}
            held={task.hold}
            blocked={task.blockedBy.length > 0}
            onChange={(stationId) => {
              const to = line.stations.find((each) => each.id === stationId);

              const sendsBack = task.handMoves.some(
                (each) => each.stationId === stationId && each.sendsBack,
              );

              if (to && sendsBack) {
                setSendingBackTo(to);
                return;
              }

              if (stopsRun(line.stations, task, stationId)) {
                setStopping(stationId);
                return;
              }

              move(stationId);
            }}
          />
        )}

        <SendBackDialog
          station={sendingBackTo?.name ?? null}
          onOpenChange={(open) => !open && setSendingBackTo(null)}
          onSend={(reason) => {
            if (sendingBackTo) {
              move(sendingBackTo.id, reason);
            }
            setSendingBackTo(null);
          }}
        />

        <StopRunDialog
          move={
            stoppingAt ? { title: task.title, station: stoppingAt.name } : null
          }
          onConfirm={() => {
            if (stoppingAt) {
              move(stoppingAt.id);
            }
            setStopping(null);
          }}
          onClose={() => setStopping(null)}
        />

        {nonEmpty(teamId) && (
          <AssigneePicker teamId={teamId} task={task} variant="row" />
        )}

        {linked && (
          <TaskSourceLink
            slug={linked.slug}
            teamId={linked.teamId}
            source={task.source}
          />
        )}

        {linked && task.origin === 'maintenance' && (
          <TaskMaintenanceLink
            slug={linked.slug}
            teamId={linked.teamId}
            taskId={task.id}
          />
        )}

        {linked && (
          <TaskChangesLink
            slug={linked.slug}
            teamId={linked.teamId}
            taskId={task.id}
          />
        )}

        {linked && (
          <TaskTraceLink
            slug={linked.slug}
            teamId={linked.teamId}
            taskId={task.id}
          />
        )}

        {linked && (
          <OpenInEditorRow
            slug={linked.slug}
            target={{ kind: 'task', id: task.id }}
          />
        )}

        <TaskPullRequestLinks teamId={teamId} task={task} />
      </section>

      {nonEmpty(teamId) && (
        <BlockedBySection
          slug={slug}
          teamId={teamId}
          task={task}
          stations={line?.stations}
        />
      )}

      <BlocksSection slug={slug} task={task} />

      <TaskCorrections teamId={teamId} taskId={task.id} />

      <RelatedSection slug={slug} task={task} />
    </aside>
  );
}
