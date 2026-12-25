import { TaskPullRequestStateIcon } from '@/components/features/board/task/TaskPullRequestStateIcon';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { ButtonLink } from '@/components/ui/button-link';
import type { MemoryPullRequestResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { pullRequestOf } from '@/lib/pull-request-link';
import { pullRequestStateWord } from '@/lib/pull-request-state';

const HELD = t('memory.memoryPullRequestPill.aPersonPushedToThis');

type MemoryPullRequestPillProps = {
  pullRequest: Pick<MemoryPullRequestResponseDto, 'url' | 'state'>;
  held?: boolean;
};

export function MemoryPullRequestPill({
  pullRequest,
  held = false,
}: MemoryPullRequestPillProps) {
  const { repository, number } = pullRequestOf(pullRequest.url);
  const values = {
    number,
    repository,
    state: pullRequestStateWord(pullRequest.state),
  };
  const pill = (
    <ButtonLink
      href={pullRequest.url}
      variant="outline"
      size="sm"
      data-slot="pull-request-pill"
      data-state={pullRequest.state}
      data-held={held || undefined}
      aria-label={
        held
          ? t('memory.memoryPullRequestPill.nameHeld', values)
          : t('memory.memoryPullRequestPill.name', values)
      }
      className="max-w-48"
    >
      <TaskPullRequestStateIcon state={pullRequest.state} />
      <span className="truncate">#{number}</span>
    </ButtonLink>
  );

  return held ? <WithTooltip tooltip={HELD}>{pill}</WithTooltip> : pill;
}
