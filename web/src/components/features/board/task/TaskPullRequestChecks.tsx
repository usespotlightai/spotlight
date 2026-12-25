import { CircleCheck, CircleDot, CircleX, type LucideIcon } from 'lucide-react';

import { t } from '@/lib/i18n';
import { checksNameOf, type PullRequestChecks } from '@/lib/pull-request-state';
import { cn } from '@/lib/utils';

const ICONS: Record<PullRequestChecks['state'], LucideIcon> = {
  passing: CircleCheck,
  pending: CircleDot,
  failing: CircleX,
  cancelled: CircleDot,
  none: CircleDot,
};

export function TaskPullRequestChecks({
  checks,
}: {
  checks: PullRequestChecks | null;
}) {
  const named = checksNameOf(checks);

  if (!checks || named === null) {
    return null;
  }

  const Icon = ICONS[checks.state];
  const failing = checks.state === 'failing';

  return (
    <p
      data-slot="pull-request-checks"
      data-state={checks.state}
      className={cn(
        'flex items-start gap-1 text-xs',
        failing ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden className="mt-px size-3 shrink-0" />
      <span>
        {failing && checks.failed.length > 0
          ? t('board.taskPullRequestChecks.failingChecks', {
              checks: checks.failed.join(', '),
            })
          : named}
      </span>
    </p>
  );
}
