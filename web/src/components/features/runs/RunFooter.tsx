import { ClosedTaskComposer } from '@/components/features/runs/ClosedTaskComposer';
import { ConfigurationChangedNotice } from '@/components/features/runs/ConfigurationChangedNotice';
import { MovedOnFooter } from '@/components/features/runs/MovedOnFooter';
import { RunComposer } from '@/components/features/runs/RunComposer';
import { RunNotStartedNotice } from '@/components/features/runs/RunNotStartedNotice';
import { WaitingComposer } from '@/components/features/runs/WaitingComposer';
import { useTaskStation } from '@/hooks/api/useTaskStation';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import {
  messageRefusal,
  stoppable,
  type TeamRun,
  WRITE_A_MESSAGE,
} from '@/lib/run';
import type { LatestRun, RunNotes } from '@/lib/run-notes';

type RunFooterProps = {
  slug: string;
  teamId: string;
  run: TeamRun;
  latest: LatestRun;
  conversation: RunNotes | undefined;
  onSent?: () => void;
};

export function RunFooter({
  slug,
  teamId,
  run,
  latest,
  conversation,
  onSent,
}: RunFooterProps) {
  const { station: current, task } = useTaskStation(
    teamId,
    conversation?.taskId,
  );
  const closed = (
    station: string,
    because: string,
    stopRunId: string | null = null,
  ) => (
    <ClosedTaskComposer
      slug={slug}
      teamId={teamId}
      taskId={conversation?.taskId}
      station={station}
      label={t('runs.runFooter.label', { station })}
      placeholder={WRITE_A_MESSAGE}
      because={because}
      stopRunId={stopRunId}
    />
  );

  if (current && task?.runNotStarted) {
    const refusedHere = messageRefusal(task.yourMessage);

    return (
      <>
        <RunNotStartedNotice
          teamId={teamId}
          taskId={task.id}
          station={current.name}
          harness={task.runNotStarted.harness}
        />
        {nonEmpty(refusedHere) ? (
          closed(current.name, refusedHere)
        ) : (
          <RunComposer
            slug={slug}
            teamId={teamId}
            runId={latest.id}
            shownRunId={run.id}
            toTask={{ stationId: current.id }}
            taskId={task.id}
            station={current.name}
            stoppable={false}
            yourMessage={task.yourMessage}
            onSent={onSent}
          />
        )}
      </>
    );
  }

  if (current && latest.yourMessage === 'moved-on') {
    return (
      <MovedOnFooter
        slug={slug}
        teamId={teamId}
        shownRunId={run.id}
        taskId={conversation?.taskId}
        current={current}
        station={run.station?.name ?? t('runs.runFooter.unnamedStation')}
        onSent={onSent}
      />
    );
  }

  if (latest.yourMessage === 'awaits-another') {
    const station = run.station?.name ?? t('runs.runFooter.unnamedStation');

    return (
      <WaitingComposer
        slug={slug}
        teamId={teamId}
        runId={latest.id}
        shownRunId={run.id}
        taskId={conversation?.taskId}
        station={station}
        label={t('runs.runFooter.label', { station })}
        stoppable={stoppable(latest)}
        onSent={onSent}
      />
    );
  }

  const refused = messageRefusal(latest.yourMessage);

  if (nonEmpty(refused)) {
    return closed(
      run.station?.name ?? t('runs.runFooter.unnamedStation'),
      refused,
      stoppable(latest) ? latest.id : null,
    );
  }

  return (
    <>
      {current && task ? (
        <ConfigurationChangedNotice
          teamId={teamId}
          task={task}
          station={current.name}
        />
      ) : null}
      <RunComposer
        slug={slug}
        teamId={teamId}
        runId={latest.id}
        shownRunId={run.id}
        taskId={conversation?.taskId}
        station={run.station?.name ?? t('runs.runFooter.unnamedStation')}
        stoppable={stoppable(latest)}
        yourMessage={latest.yourMessage}
        onSent={onSent}
      />
    </>
  );
}
