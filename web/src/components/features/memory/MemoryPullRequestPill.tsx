import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { ButtonLink } from '@/components/ui/button-link';
import type { MemoryPullRequestResponseDto } from '@/lib/api';
import { pullRequestOf } from '@/lib/pull-request-link';
import { pullRequestStateName } from '@/lib/pull-request-state';

const HELD =
  'A person pushed to this pull request, so Spotlight no longer changes it. Remove a memory from it by hand.';

type MemoryPullRequestPillProps = {
  pullRequest: Pick<MemoryPullRequestResponseDto, 'url' | 'state'>;
  held?: boolean;
};

export function MemoryPullRequestPill({
  pullRequest,
  held = false,
}: MemoryPullRequestPillProps) {
  const { repository, number } = pullRequestOf(pullRequest.url);
  const named = pullRequestStateName(pullRequest.state);
  const pill = (
    <ButtonLink
      href={pullRequest.url}
      variant="outline"
      size="sm"
      data-slot="pull-request-pill"
      data-state={pullRequest.state}
      data-held={held || undefined}
      aria-label={`Pull request ${number} in ${repository}, ${named?.toLowerCase() ?? pullRequest.state}${held ? ', changed by a person' : ''}`}
      className="max-w-48"
    >
      <TaskPullRequestStateIcon state={pullRequest.state} />
      <span className="truncate">#{number}</span>
    </ButtonLink>
  );

  return held ? <WithTooltip tooltip={HELD}>{pill}</WithTooltip> : pill;
}
