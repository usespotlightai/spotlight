import { Fragment, type ReactNode } from 'react';

import { RepliesLost } from '@/components/features/agent/RepliesLost';
import { AgentEntryItem } from '@/components/features/agents/AgentEntryItem';
import { AgentHello } from '@/components/features/agents/AgentHello';
import { AgentRunNow } from '@/components/features/agents/AgentRunNow';
import { EntryDay } from '@/components/features/agents/EntryDay';
import { EntryThread } from '@/components/features/agents/EntryThread';
import { RepliesRule } from '@/components/features/agents/RepliesRule';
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
  agentEntriesOf,
  type AgentEntry,
  saidIn,
  threadPlacesOf,
} from '@/lib/agent-entries';
import type { ArtifactResponseDto, ChatSummaryResponseDto } from '@/lib/api';
import { answersSomeone, type Chat } from '@/lib/chat';
import { DecisionTrayContext } from '@/lib/decision-tray';
import { JournalDemandContext } from '@/lib/journal-demand';
import { nonEmpty } from '@/lib/non-empty';
import { busy, sameDay, type TeamAgent } from '@/lib/team-agent';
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
  const replies = start === undefined ? 0 : saidIn(entries);
  const progress = chat && answersSomeone(chat) ? chat.progress : null;
  const here = chat?.scope === 'main';
  const working = progress !== null || (here && busy(agent.mood));
  const lastSaid = entries.findLastIndex((entry) => entry.kind === 'agent');
  const newest = entries.at(-1);
  const lastMoment =
    newest?.kind === 'agent' && progress === 'in-progress'
      ? newest.moments.at(-1)
      : undefined;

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
            {replies > 0 && <RepliesRule count={replies} />}

            {start === undefined && entries.length === 0 && !working && (
              <AgentHello
                slug={slug}
                agent={agent}
                needsHost={chat !== undefined && !nonEmpty(chat.harness)}
              />
            )}

            {chat &&
              entries.map((entry, at) => {
                const before = at === 0 ? undefined : entries.at(at - 1);
                const newDay = !before || !sameDay(before.at, entry.at);

                return (
                  <Fragment key={entry.id}>
                    {newDay && start === undefined && (
                      <EntryDay entry={entry} />
                    )}
                    <AgentEntryItem
                      ref={
                        entry.kind === 'agent' && entry.runId !== null
                          ? sight([entry.runId])
                          : undefined
                      }
                      slug={slug}
                      teamId={teamId}
                      agent={agent}
                      chat={chat}
                      entry={entry}
                      artifacts={artifacts}
                      continued={
                        !newDay &&
                        before.kind === 'agent' &&
                        entry.kind === 'agent'
                      }
                      mood={
                        here && !working && at === lastSaid ? agent.mood : null
                      }
                      live={lastMoment?.kind === 'worked' ? lastMoment : null}
                      threadId={threadId}
                      cardOf={cardOf}
                    >
                      <EntryThread
                        agent={agent}
                        entry={entry}
                        threads={threads}
                        places={places}
                      />
                    </AgentEntryItem>
                  </Fragment>
                );
              })}

            <AgentRunNow
              slug={slug}
              agent={agent}
              chat={chat}
              journals={journals}
              progress={progress}
            />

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
