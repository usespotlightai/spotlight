import type { ReactNode } from 'react';

import { TaskLinkChips } from '@/components/features/board/task/TaskLinkChips';
import { TaskPullRequestPill } from '@/components/features/board/task/TaskPullRequestPill';
import { TaskState } from '@/components/features/board/task/TaskState';
import { useBoardTaskPullRequests } from '@/hooks/api/useTaskPullRequests';
import { showsState, type Task } from '@/lib/task';

const columnsOf = (count: number): string =>
  count > 1
    ? `repeat(${count - 1}, minmax(3rem, max-content)) max-content`
    : 'max-content';

type TaskRowPillsProps = {
  teamId: string;
  task: Task;
  stateTo?: string;
};

export function TaskRowPills({ teamId, task, stateTo }: TaskRowPillsProps) {
  const { data: pullRequests = [] } = useBoardTaskPullRequests(teamId, task);
  const pills: { key: string; pill: ReactNode }[] = [
    ...pullRequests.map((pullRequest) => ({
      key: pullRequest.url,
      pill: <TaskPullRequestPill pullRequest={pullRequest} look="tag" />,
    })),
    ...(showsState(task)
      ? [{ key: 'state', pill: <TaskState task={task} stateTo={stateTo} /> }]
      : []),
    ...(task.blockedBy.length > 0 || task.blocks.length > 0
      ? [{ key: 'links', pill: <TaskLinkChips task={task} /> }]
      : []),
  ];

  if (pills.length === 0) {
    return null;
  }

  return (
    <span
      data-slot="task-row-pills"
      style={{ gridTemplateColumns: columnsOf(pills.length) }}
      className="hidden shrink-[1000] grid-flow-col items-center gap-1.5 @xl/pane:grid"
    >
      {pills.map(({ key, pill }) => (
        <span
          key={key}
          className="relative flex gap-1.5 focus-within:z-10 hover:z-10"
        >
          {pill}
        </span>
      ))}
    </span>
  );
}
