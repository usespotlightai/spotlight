import { TaskPullRequestLink } from '@/components/features/board/task/TaskPullRequestLink';
import { useTaskPullRequests } from '@/hooks/api/useTaskPullRequests';
import { pullRequestStateAt } from '@/lib/pull-request-state';
import type { Task } from '@/lib/task';

export function TaskPullRequestLinks({
  teamId,
  task,
}: {
  teamId?: string;
  task: Task;
}) {
  const { data: pullRequests = [] } = useTaskPullRequests(
    teamId,
    task.pullRequests.length > 0 ? task.id : null,
  );

  return task.pullRequests.map((href) => (
    <TaskPullRequestLink
      key={href}
      href={href}
      named={task.pullRequests.length > 1}
      state={pullRequestStateAt(pullRequests, href)}
    />
  ));
}
