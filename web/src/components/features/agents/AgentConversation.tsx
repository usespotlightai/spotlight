import { Fragment, type ReactNode } from 'react';

import { AgentEntryItem } from '@/components/features/agents/AgentEntryItem';
import { AgentHello } from '@/components/features/agents/AgentHello';
import { AgentNow } from '@/components/features/agents/AgentNow';
import { DayMarker } from '@/components/features/agents/DayMarker';
import { TimeMarker } from '@/components/features/inbox/conversation/TimeMarker';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useStickToBottom } from '@/hooks/useStickToBottom';
import {
  type AgentArtifact,
  type AgentEntry,
  type AgentThread,
  busy,
  sameDay,
  type TeamAgent,
} from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentConversationProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  needsHost?: boolean;
  entries: readonly AgentEntry[];
  artifacts: readonly AgentArtifact[];
  // Absent where a reply cannot start a thread: in a thread and in a private chat.
  threads?: readonly AgentThread[];
  // The thread it is, so what is opened from it leads back to it.
  threadId?: string;
  // Whether what the agent does now happens in this conversation.
  here: boolean;
  footer: ReactNode;
};

export function AgentConversation({
  slug,
  teamId,
  agent,
  needsHost,
  entries,
  artifacts,
  threads,
  threadId,
  here,
  footer,
}: AgentConversationProps) {
  const scroller = useStickToBottom<HTMLDivElement>(
    entries.filter((entry) => entry.kind === 'person').length,
  );
  const working = here && busy(agent.mood);
  const lastSaid = entries.findLastIndex(
    (entry) => entry.kind === 'agent' && entry.agent.id === agent.id,
  );

  return (
    <ScrollArea
      className="min-h-0 min-w-0 flex-1"
      viewportRef={scroller}
      contentClassName="min-h-full flex"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn(THREAD_COLUMN, 'flex flex-1 flex-col gap-6')}>
          {entries.length === 0 && (
            <AgentHello slug={slug} agent={agent} needsHost={needsHost} />
          )}

          {entries.map((entry, at) => {
            const before = entries.at(at === 0 ? entries.length : at - 1);
            const newDay = !before || !sameDay(before.at, entry.at);

            return (
              <Fragment key={entry.id}>
                {newDay &&
                  (entry.kind === 'person' ? (
                    <TimeMarker at={entry.at} />
                  ) : (
                    <DayMarker at={entry.at} />
                  ))}
                <AgentEntryItem
                  slug={slug}
                  teamId={teamId}
                  entry={entry}
                  artifacts={artifacts}
                  continued={
                    !newDay &&
                    before.kind === 'agent' &&
                    entry.kind === 'agent' &&
                    before.agent.id === entry.agent.id
                  }
                  mood={here && !working && at === lastSaid ? agent.mood : null}
                  threads={threads}
                  threadId={threadId}
                />
              </Fragment>
            );
          })}

          {working && <AgentNow agent={agent} />}
        </div>

        <div className="sticky bottom-0 z-20">
          <ComposerFooter>{footer}</ComposerFooter>
        </div>
      </div>
    </ScrollArea>
  );
}
