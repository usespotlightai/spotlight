import { StationIcon } from '@/components/features/board/column/StationIcon';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useLines } from '@/hooks/api/useLines';
import type { GoalTaskResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { taskPath } from '@/lib/task';

type GoalTasksProps = {
  slug: string;
  teamId: string;
  tasks: readonly GoalTaskResponseDto[];
};

/** The tasks that an agent started for its goal, with where each one is. */
export function GoalTasks({ slug, teamId, tasks }: GoalTasksProps) {
  const { data: lines = [] } = useLines(teamId);

  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {tasks.map((task) => {
        const stations =
          lines.find((line) => line.id === task.lineId)?.stations ?? [];
        const at = stations.findIndex((each) => each.id === task.stationId);

        return (
          <li key={task.id}>
            <TrailLink
              to={taskPath(slug, teamId, task.id)}
              className="-mx-2 flex min-h-7 items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
            >
              <StationIcon
                share={
                  task.finished ? 1 : (at + 1) / Math.max(stations.length, 1)
                }
                className="text-primary"
              />
              <span className="min-w-0 flex-1 truncate text-foreground">
                {task.title}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {task.finished
                  ? t('agents.goalTasks.done')
                  : task.waits
                    ? t('agents.goalTasks.waits')
                    : stations[at]?.name}
              </span>
            </TrailLink>
          </li>
        );
      })}
    </ul>
  );
}
