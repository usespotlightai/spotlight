import { TaskPullRequestCard } from '@/components/features/board/task/TaskPullRequestCard';
import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { ButtonLink } from '@/components/ui/button-link';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import { nonEmpty } from '@/lib/non-empty';
import { pullRequestOf } from '@/lib/pull-request-link';
import {
  pullRequestStateName,
  type TaskPullRequest,
} from '@/lib/pull-request-state';

export function TaskPullRequestPill({
  pullRequest,
}: {
  pullRequest: TaskPullRequest;
}) {
  const { repository, number } = pullRequestOf(pullRequest.url);
  const { state } = pullRequest;
  const named = pullRequestStateName(state);

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={100}
        render={
          <ButtonLink
            href={pullRequest.url}
            variant="outline"
            className="max-w-64"
          />
        }
        data-slot="pull-request-pill"
        data-state={state ?? undefined}
        aria-label={`Pull request ${number} in ${repository}${nonEmpty(named) ? `, ${named.toLowerCase()}` : ''}`}
      >
        <TaskPullRequestStateIcon state={state} />
        <span className="truncate">#{number}</span>
      </HoverCardTrigger>
      <HoverCardContent className="w-72 p-3">
        <TaskPullRequestCard pullRequest={pullRequest} />
      </HoverCardContent>
    </HoverCard>
  );
}
