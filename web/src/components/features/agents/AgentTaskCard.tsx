import { useState } from 'react';

import { StationIcon } from '@/components/features/board/column/StationIcon';
import { DeleteTaskDialog } from '@/components/features/board/task/DeleteTaskDialog';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { Button } from '@/components/ui/button';
import { useDeleteTask } from '@/hooks/api/useDeleteTask';
import { useLines } from '@/hooks/api/useLines';
import { useTasks } from '@/hooks/api/useTasks';
import type { TaskResponseDto } from '@/lib/api';
import type { Proposal } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { taskPath } from '@/lib/task';

type AgentTaskCardProps = {
  slug: string;
  teamId: string;
  taskId: string;
  proposal: Proposal;
  // Whether the chat already says how it ended.
  ended: boolean;
};

// Deleting one that no agent worked on loses nothing, so it asks nothing.
const worked = ({ progress, startsOver }: TaskResponseDto): boolean =>
  startsOver || (progress !== null && progress !== 'queued');

/** A task that the agent started, with a way to stop it. */
export function AgentTaskCard({
  slug,
  teamId,
  taskId,
  proposal,
  ended,
}: AgentTaskCardProps) {
  const [confirming, setConfirming] = useState(false);
  const { data: tasks } = useTasks(teamId);
  const { data: lines } = useLines(teamId);
  const remove = useDeleteTask();
  const task = tasks?.find((each) => each.id === taskId);
  const stations =
    lines?.find((line) => line.id === proposal.lineId)?.stations ?? [];
  const at = stations.findIndex((station) => station.id === task?.stationId);
  const station = stations.at(at === -1 ? stations.length : at);
  const place = at === -1 ? (proposal.stationPosition ?? 0) : at;
  const count = at === -1 ? (proposal.stationCount ?? 1) : stations.length;
  const cancel = () => {
    setConfirming(false);
    remove.mutate({ teamId, taskId });
  };

  return (
    <div className="relative flex items-center rounded-xl border border-border bg-card pr-1.5 shadow-xs transition-colors hover:bg-muted/50">
      <TrailLink
        to={taskPath(slug, teamId, taskId)}
        className="flex min-w-0 flex-1 items-center gap-2 px-3.5 py-2.5 text-sm outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
      >
        <StationIcon
          share={ended ? 1 : (place + 1) / Math.max(count, 1)}
          className="text-primary"
        />
        <span className="min-w-0 flex-1 truncate text-foreground">
          {task?.title ?? proposal.title}
        </span>
        {!ended && (
          <span className="shrink-0 text-muted-foreground text-xs">
            {station?.name ?? proposal.stationName}
          </span>
        )}
      </TrailLink>

      {task && !task.finished && !ended && (
        <>
          <Button
            variant="ghost"
            size="sm"
            className="relative hover:bg-foreground/8 dark:hover:bg-foreground/10"
            aria-label={t('agents.agentTask.cancelNamed', {
              title: task.title,
            })}
            disabled={remove.isPending}
            onClick={() => (worked(task) ? setConfirming(true) : cancel())}
          >
            {t('agents.agentTask.cancel')}
          </Button>
          <DeleteTaskDialog
            title={task.title}
            running={task.progress !== null}
            open={confirming}
            onOpenChange={setConfirming}
            onDelete={cancel}
          />
        </>
      )}
    </div>
  );
}
