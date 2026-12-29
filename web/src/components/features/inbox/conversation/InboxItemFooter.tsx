import { InboxComposer } from '@/components/features/inbox/conversation/InboxComposer';
import { ClosedTaskComposer } from '@/components/features/runs/ClosedTaskComposer';
import { ConfigurationChangedNotice } from '@/components/features/runs/ConfigurationChangedNotice';
import { RunNotStartedNotice } from '@/components/features/runs/RunNotStartedNotice';
import { useTaskStation } from '@/hooks/api/useTaskStation';
import { t } from '@/lib/i18n';
import {
  answerPlaceholder,
  asksTheTeam,
  followed,
  type InboxItem,
} from '@/lib/inbox';
import { type Progress, stoppable } from '@/lib/run';

type TaskStation = ReturnType<typeof useTaskStation>;

function TaskNotices({
  teamId,
  station,
  task,
}: {
  teamId: string;
  station: TaskStation['station'];
  task: TaskStation['task'];
}) {
  if (!station || !task) {
    return null;
  }

  return (
    <>
      {task.runNotStarted ? (
        <RunNotStartedNotice
          teamId={teamId}
          taskId={task.id}
          station={station.name}
          harness={task.runNotStarted.harness}
        />
      ) : null}
      <ConfigurationChangedNotice
        teamId={teamId}
        task={task}
        station={station.name}
      />
    </>
  );
}

const readOnlyBecause = (item: InboxItem): string => {
  if (item.standing !== null) {
    return t('inbox.inboxItemFooter.viewerReadOnly');
  }

  return asksTheTeam(item)
    ? t('inbox.inboxItemFooter.teamOnly')
    : t('inbox.inboxItemFooter.assigneeOnly');
};

type InboxItemFooterProps = {
  slug: string;
  item: InboxItem;
  conversationId: string;
  progress: Progress | null;
  lastSeen?: number;
};

export function InboxItemFooter({
  slug,
  item,
  conversationId,
  progress,
  lastSeen,
}: InboxItemFooterProps) {
  const { line, station, task } = useTaskStation(item.teamId, item.taskId);
  const placeholder = answerPlaceholder(item.station, line?.stations);

  if (!item.resolved && !item.answerable && followed(item)) {
    return (
      <ClosedTaskComposer
        slug={slug}
        teamId={item.teamId}
        taskId={item.taskId}
        station={item.station}
        label={t('inbox.inboxItemFooter.label', {
          station: item.station,
        })}
        placeholder={placeholder}
        because={t('inbox.inboxItemFooter.followerReadOnly')}
        stopRunId={stoppable({ ...item, progress }) ? item.runId : null}
      />
    );
  }

  if (!item.resolved && !item.answerable) {
    return (
      <p className="pb-5 text-center text-muted-foreground text-xs">
        {readOnlyBecause(item)}
      </p>
    );
  }

  if (!item.resolved) {
    return (
      <>
        <TaskNotices teamId={item.teamId} station={station} task={task} />
        <InboxComposer
          slug={slug}
          itemId={conversationId}
          taskId={item.taskId}
          station={item.station}
          teamId={item.teamId}
          runId={item.runId}
          stoppable={stoppable({ ...item, progress })}
          lastSeen={lastSeen}
        />
      </>
    );
  }

  const { currentStation } = item;

  return (
    <ClosedTaskComposer
      slug={slug}
      teamId={item.teamId}
      taskId={item.taskId}
      station={item.station}
      label={t('inbox.inboxItemFooter.label', {
        station: item.station,
      })}
      placeholder={placeholder}
      because={
        currentStation.name === item.station
          ? t('inbox.inboxItemFooter.conversationClosed')
          : t('inbox.inboxItemFooter.movedTo', {
              name: currentStation.name,
            })
      }
    />
  );
}
