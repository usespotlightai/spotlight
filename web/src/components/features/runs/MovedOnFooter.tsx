import { ClosedTaskComposer } from '@/components/features/runs/ClosedTaskComposer';
import { RunComposer } from '@/components/features/runs/RunComposer';
import { WaitingComposer } from '@/components/features/runs/WaitingComposer';
import { useTaskRuns } from '@/hooks/api/useTaskRuns';
import { t } from '@/lib/i18n';
import {
  messageRefusal,
  newestRunAt,
  stoppable,
  WRITE_A_MESSAGE,
} from '@/lib/run';

type MovedOnFooterProps = {
  slug: string;
  teamId: string;
  shownRunId: string;
  taskId: string | undefined;
  current: { id: string; name: string };
  station: string;
  onSent?: () => void;
};

export function MovedOnFooter({
  slug,
  teamId,
  shownRunId,
  taskId,
  current,
  station,
  onSent,
}: MovedOnFooterProps) {
  const { data: runs } = useTaskRuns(teamId, taskId);

  if (!runs) {
    return null;
  }

  const there = newestRunAt(runs, current.id);
  const refused = there && messageRefusal(there.yourMessage);

  if (there?.yourMessage === 'awaits-another') {
    return (
      <WaitingComposer
        slug={slug}
        teamId={teamId}
        runId={there.id}
        shownRunId={shownRunId}
        taskId={taskId}
        station={current.name}
        label={t('runs.movedOnFooter.currentStationLabel', {
          name: current.name,
        })}
        stoppable={stoppable(there)}
        onSent={onSent}
      />
    );
  }

  if (there !== null && refused !== null && refused !== '') {
    return (
      <ClosedTaskComposer
        slug={slug}
        teamId={teamId}
        taskId={taskId}
        station={current.name}
        label={t('runs.movedOnFooter.currentStationLabel', {
          name: current.name,
        })}
        placeholder={WRITE_A_MESSAGE}
        because={refused}
        stopRunId={stoppable(there) ? there.id : null}
      />
    );
  }

  if (there) {
    return (
      <RunComposer
        slug={slug}
        teamId={teamId}
        runId={there.id}
        shownRunId={shownRunId}
        taskId={taskId}
        station={current.name}
        stoppable={stoppable(there)}
        yourMessage={there.yourMessage}
        onSent={onSent}
      />
    );
  }

  return (
    <ClosedTaskComposer
      slug={slug}
      teamId={teamId}
      taskId={taskId}
      station={station}
      label={t('runs.movedOnFooter.label', { station })}
      placeholder={WRITE_A_MESSAGE}
      because={t('runs.movedOnFooter.movedTo', {
        name: current.name,
      })}
    />
  );
}
