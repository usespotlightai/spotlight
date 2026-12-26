import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { t } from '@/lib/i18n';
import { pullRequestOf } from '@/lib/pull-request-link';
import {
  type PullRequestState,
  pullRequestStateWord,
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
          ? t('board.taskPullRequestLink.pullRequestInRepository', {
              repository: pullRequestOf(href).repository,
            })
          : t('board.taskPullRequestLink.pullRequest')}
        {state && (
          <span className="sr-only">
            {t('board.taskPullRequestLink.inState', {
              state: pullRequestStateWord(state),
            })}
          </span>
        )}
      </span>
    </a>
  );
}
