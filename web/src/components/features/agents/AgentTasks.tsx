import { StationIcon } from '@/components/features/board/column/StationIcon';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { taskPath } from '@/lib/task';
import type { AgentTask } from '@/lib/team-agent';

type AgentTasksProps = {
  slug: string;
  teamId: string;
  tasks: readonly AgentTask[];
};

export function AgentTasks({ slug, teamId, tasks }: AgentTasksProps) {
  return (
    <ul className="mt-1.5 flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      {tasks.map((task) => (
        <li key={task.id}>
          <TrailLink
            to={taskPath(slug, teamId, task.id)}
            className="flex items-center gap-2 px-3.5 py-2.5 text-sm outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <StationIcon share={task.progress} className="text-primary" />
            <span className="min-w-0 flex-1 truncate text-foreground">
              {task.title}
            </span>
            <span className="shrink-0 text-muted-foreground text-xs">
              {task.station}
            </span>
          </TrailLink>
        </li>
      ))}
    </ul>
  );
}
