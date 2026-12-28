import type { ReactNode } from 'react';

import { RepliesLost } from '@/components/features/agent/RepliesLost';
import { AgentHello } from '@/components/features/agents/AgentHello';
import { AgentRunNow } from '@/components/features/agents/AgentRunNow';
import { AgentTurnEntries } from '@/components/features/agents/AgentTurnEntries';
import { RepliesDivider } from '@/components/features/agents/RepliesDivider';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { DecisionTray } from '@/components/shared/decision-tray/DecisionTray';
import { DecisionTraySpace } from '@/components/shared/decision-tray/DecisionTraySpace';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { RunJournals } from '@/hooks/api/useRunJournals';
import { useChatDecisions } from '@/hooks/useChatDecisions';
import { useJournalSight } from '@/hooks/useJournalSight';
import { useStickToBottom } from '@/hooks/useStickToBottom';
import {
  conversationActivityOf,
  agentEntriesOf,
  type AgentEntry,
  replyCount,
  threadPlacesOf,
  turnsOf,
} from '@/lib/agent-entries';
import type { ArtifactResponseDto, ChatSummaryResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import { DecisionTrayContext } from '@/lib/decision-tray';
import { JournalDemandContext } from '@/lib/journal-demand';
import { nonEmpty } from '@/lib/non-empty';
import type { TeamAgent } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentConversationProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  // Absent for a thread that nobody replied in yet.
  chat?: Chat;
  journal: RunJournals;
  artifacts: readonly ArtifactResponseDto[];
  // Shown above it: what a thread is about.
  start?: ReactNode;
  // When the last of that was written.
  startAt?: string;
  // Absent where a reply cannot start a thread: in a thread and in a private chat.
  threads?: readonly ChatSummaryResponseDto[];
  // The thread it is, so what is opened from it leads back to it.
  threadId?: string;
  footer: ReactNode;
};

/** A conversation with a named agent. */
export function AgentConversation({
  journal,
  ...conversation
}: AgentConversationProps) {
  return (
    <JournalDemandContext value={journal.demand}>
      <Conversation journal={journal} {...conversation} />
    </JournalDemandContext>
  );
}

function Conversation({
  slug,
  teamId,
  agent,
  chat,
  journal,
  artifacts,
  start,
  startAt,
  threads,
  threadId,
  footer,
}: AgentConversationProps) {
  const journals = journal.data ?? [];
  const entries: readonly AgentEntry[] = chat
    ? agentEntriesOf({
        chat,
        journals,
        runs: journal.demand.runs,
        artifacts,
        work: chat.scope === 'private',
      })
    : [];
  const scroller = useStickToBottom<HTMLDivElement>(
    entries.filter((entry) => entry.kind === 'person').length,
  );
  const sight = useJournalSight(scroller);
  const { tray, cardOf } = useChatDecisions(
    slug,
    teamId,
    chat,
    entries.flatMap((entry) => (entry.kind === 'agent' ? entry.moments : [])),
  );
  const places = threadPlacesOf(entries);
  const inThread = threadId !== undefined;
  const replies = start === undefined ? 0 : replyCount(entries);
  const { progress, working, resting, live } = conversationActivityOf(
    chat,
    entries,
    agent.mood,
  );
  const turns = turnsOf(entries, startAt);
  const now = (
    <AgentRunNow
      slug={slug}
      agent={agent}
      chat={chat}
      journals={journals}
      progress={progress}
    />
  );

  return (
    <DecisionTrayContext value={tray}>
      <ScrollArea
        className="min-h-0 min-w-0 flex-1"
        viewportRef={scroller}
        contentClassName="min-h-full flex"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            className={cn(
              THREAD_COLUMN,
              'flex flex-col gap-6',
              // In a thread, the composer comes right below the last message.
              inThread ? 'pb-0 @xl/pane:pb-0' : 'flex-1',
            )}
          >
            {start}
            {replies > 0 && <RepliesDivider count={replies} />}

            {start === undefined && entries.length === 0 && !working && (
              <AgentHello
                slug={slug}
                agent={agent}
                needsHost={chat !== undefined && !nonEmpty(chat.harness)}
              />
            )}

            {chat &&
              turns.map((turn, at) => (
                <AgentTurnEntries
                  key={turn.entries[0].id}
                  turn={turn}
                  slug={slug}
                  teamId={teamId}
                  agent={agent}
                  chat={chat}
                  artifacts={artifacts}
                  threads={threads}
                  places={places}
                  threadId={threadId}
                  cardOf={cardOf}
                  sight={sight}
                  resting={resting}
                  live={live}
                >
                  {at === turns.length - 1 && now}
                </AgentTurnEntries>
              ))}

            {turns.length === 0 && now}

            <RepliesLost journal={journal} />

            <DecisionTraySpace />
          </div>

          <div className="sticky bottom-0 z-20">
            <ComposerFooter>
              <DecisionTray tray={tray}>{footer}</DecisionTray>
            </ComposerFooter>
          </div>
        </div>
      </ScrollArea>
    </DecisionTrayContext>
  );
}
