import { Link } from 'react-router';

import { ClosedTaskComposer } from '@/components/features/runs/ClosedTaskComposer';
import {
  RunComposer,
  WRITE_A_MESSAGE,
} from '@/components/features/runs/RunComposer';
import { TEXT_LINK } from '@/components/shared/text-link';
import { useTaskRuns } from '@/hooks/api/useTaskRuns';
import type { StationResponseDto } from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { messageRefusal, newestRunAt, stoppable } from '@/lib/run';
import { taskPath } from '@/lib/task';
import { teamSectionPath } from '@/lib/team';

type MovedOnFooterProps = {
  slug: string;
  teamId: string;
  taskId: string | undefined;
  current: Pick<StationResponseDto, 'id' | 'name' | 'kind'>;
  station: string;
  onSent?: () => void;
};

export function MovedOnFooter({
  slug,
  teamId,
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

  if (there !== null && refused !== null && refused !== '') {
    return (
      <ClosedTaskComposer
        slug={slug}
        teamId={teamId}
        taskId={taskId}
        station={current.name}
        label={`Message ${current.name}`}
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
        taskId={taskId}
        station={current.name}
        stoppable={stoppable(there)}
        yourMessage={there.yourMessage}
        onSent={onSent}
      />
    );
  }

  const completed = current.kind === 'completed';

  return (
    <ClosedTaskComposer
      slug={slug}
      teamId={teamId}
      taskId={taskId}
      station={station}
      label={`Message ${station}`}
      placeholder={WRITE_A_MESSAGE}
      because={
        completed
          ? 'This run is finished and the task is completed. Messages here reach no one.'
          : `The task has moved to ${current.name}. Messages here reach no one.`
      }
      next={
        completed ? (
          <Link
            to={teamSectionPath(slug, teamId, 'agent')}
            className={TEXT_LINK}
          >
            Ask the agent for a new task
          </Link>
        ) : (
          nonEmpty(taskId) && (
            <Link to={taskPath(slug, teamId, taskId)} className={TEXT_LINK}>
              Open the task
            </Link>
          )
        )
      }
    />
  );
}
