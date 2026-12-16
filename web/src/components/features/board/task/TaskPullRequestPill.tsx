import { CircleX } from 'lucide-react';

import { TaskPullRequestCard } from '@/components/features/board/task/TaskPullRequestCard';
import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { Tag } from '@/components/shared/Tag';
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

type TaskPullRequestPillProps = {
  pullRequest: TaskPullRequest;
  look?: 'button' | 'tag';
};

export function TaskPullRequestPill({
  pullRequest,
  look = 'button',
}: TaskPullRequestPillProps) {
  const { repository, number } = pullRequestOf(pullRequest.url);
  const { state } = pullRequest;
  const named = pullRequestStateName(state);
  const red = checksFail(pullRequest);
  const label = `Pull request ${number} in ${repository}${nonEmpty(named) ? `, ${named.toLowerCase()}` : ''}${red ? ', checks failing' : ''}`;
  const icon = red ? (
    <CircleX
      aria-hidden
      data-slot="pull-request-checks-failing"
      className="size-3.5 shrink-0 text-destructive"
    />
  ) : (
    <TaskPullRequestStateIcon state={state} />
  );

  return (
    <HoverCard>
      <HoverCardTrigger
        delay={100}
        render={
          look === 'tag' ? (
            <a
              href={pullRequest.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={label}
              className="group/pull-request flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ) : (
            <ButtonLink
              href={pullRequest.url}
              variant="outline"
              aria-label={label}
              className="max-w-64"
            />
          )
        }
        data-slot="pull-request-pill"
        data-state={state ?? undefined}
        data-checks={pullRequest.checks?.state}
      >
        {look === 'tag' ? (
          <Tag
            lead={icon}
            className="transition-colors group-hover/pull-request:text-foreground"
          >
            #{number}
          </Tag>
        ) : (
          <>
            {icon}
            <span className="truncate">#{number}</span>
          </>
        )}
      </HoverCardTrigger>
      <HoverCardContent className="w-72 p-3">
        <TaskPullRequestCard pullRequest={pullRequest} />
      </HoverCardContent>
    </HoverCard>
  );
}
