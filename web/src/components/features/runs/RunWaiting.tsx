import { CirclePause, Inbox } from 'lucide-react';

import { ButtonLink } from '@/components/ui/button-link';
import { t } from '@/lib/i18n';
import { inboxItemPath, inboxPath } from '@/lib/inbox';
import { type Run, runStatus } from '@/lib/run';

type RunWaitingProps = {
  slug: string;
  run: Run;
};

export function RunWaiting({ slug, run }: RunWaitingProps) {
  return (
    <div
      data-slot="run-waiting"
      className="flex items-center gap-1.5 text-muted-foreground text-xs leading-6"
    >
      <CirclePause className="size-4 shrink-0" aria-hidden />

      <span className="font-medium text-foreground">{runStatus(run)}</span>

      <ButtonLink
        variant="outline"
        size="sm"
        to={
          run.review
            ? inboxItemPath(slug, run.review.conversationId, run.id)
            : inboxPath(slug)
        }
        className="ml-auto"
      >
        <Inbox aria-hidden className="size-3" />
        {run.yourMessage === 'answer'
          ? t('runs.runWaiting.answerInTheInbox')
          : t('runs.runWaiting.openInTheInbox')}
      </ButtonLink>
    </div>
  );
}
