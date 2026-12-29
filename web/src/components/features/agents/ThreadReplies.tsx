import { MessageSquare } from 'lucide-react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { panelSearch } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';

/** Leads from a message to the thread that people started from it. */
export function ThreadReplies({ thread }: { thread: ChatSummaryResponseDto }) {
  return (
    <TrailLink
      to={{ search: panelSearch({ thread: thread.id }) }}
      aria-label={t('agents.threadReplies.open', { title: thread.title })}
      className="group/replies flex w-fit max-w-full items-center gap-2 rounded-md py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageSquare
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 truncate font-medium text-foreground underline-offset-2 group-hover/replies:underline">
        {t('agents.threadReplies.label')}
      </span>
      {thread.progress === 'in-progress' ? (
        <span className="shrink-0 step-shine">
          {t('agents.threadReplies.working')}
        </span>
      ) : (
        <span className="shrink-0 text-muted-foreground">
          {since(thread.updatedAt)}
        </span>
      )}
      {(thread.unread || thread.waitingForYou) && (
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full bg-primary"
        />
      )}
    </TrailLink>
  );
}
