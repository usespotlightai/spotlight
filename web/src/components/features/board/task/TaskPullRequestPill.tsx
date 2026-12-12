import { CircleX } from 'lucide-react';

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
  checksFail,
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
  const red = checksFail(pullRequest);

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
        data-checks={pullRequest.checks?.state}
        aria-label={`Pull request ${number} in ${repository}${nonEmpty(named) ? `, ${named.toLowerCase()}` : ''}${red ? ', checks failing' : ''}`}
      >
        {red ? (
          <CircleX
            aria-hidden
            data-slot="pull-request-checks-failing"
            className="size-3.5 shrink-0 text-destructive"
          />
        ) : (
          <TaskPullRequestStateIcon state={state} />
        )}
        <span className="truncate">#{number}</span>
      </HoverCardTrigger>
      <HoverCardContent className="w-72 p-3">
        <TaskPullRequestCard pullRequest={pullRequest} />
      </HoverCardContent>
    </HoverCard>
  );
}
