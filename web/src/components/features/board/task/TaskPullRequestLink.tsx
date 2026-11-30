import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { nonEmpty } from '@/lib/non-empty';
import { pullRequestOf } from '@/lib/pull-request-link';
import {
  type PullRequestState,
  pullRequestStateName,
} from '@/lib/pull-request-state';

type TaskPullRequestLinkProps = {
  href: string;
  named: boolean;
  state: PullRequestState | null;
};

export function TaskPullRequestLink({
  href,
  named,
  state,
}: TaskPullRequestLinkProps) {
  const stateName = pullRequestStateName(state);

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      data-state={state ?? undefined}
      className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-accent"
    >
      <TaskPullRequestStateIcon state={state} className="size-4" />

      <span className="truncate text-foreground">
        {named
          ? `Pull request in ${pullRequestOf(href).repository}`
          : 'Pull request'}
        {nonEmpty(stateName) && (
          <span className="sr-only">, {stateName.toLowerCase()}</span>
        )}
      </span>
    </a>
  );
}
