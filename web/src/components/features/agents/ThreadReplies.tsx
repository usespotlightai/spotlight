import { MessageSquare } from 'lucide-react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { panelSearch } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import { cn } from '@/lib/utils';

/** Leads from a message to the thread that people started from it. */
export function ThreadReplies({ thread }: { thread: ChatSummaryResponseDto }) {
  const working = thread.progress === 'in-progress';
  const when = working
    ? t('agents.threadReplies.working')
    : since(thread.updatedAt);

  return (
    <TrailLink
      to={{ search: panelSearch({ thread: thread.id }) }}
      aria-label={t('agents.threadReplies.open', {
        title: thread.title,
        when,
      })}
      className="group/replies flex w-fit max-w-full items-center gap-2 rounded-md py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageSquare
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 truncate font-medium text-foreground underline-offset-2 group-hover/replies:underline">
        {t('agents.threadReplies.label')}
      </span>
      <span
        className={cn(
          'shrink-0',
          working ? 'step-shine' : 'text-muted-foreground',
        )}
      >
        {when}
      </span>
      {(thread.unread || thread.waitingForYou) && (
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-primary"
        />
      )}
    </TrailLink>
  );
}
