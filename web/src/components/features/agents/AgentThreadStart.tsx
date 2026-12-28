import { Fragment } from 'react';

import { AgentEntryItem } from '@/components/features/agents/AgentEntryItem';
import { EntryDay } from '@/components/features/agents/EntryDay';
import { useChatDecisions } from '@/hooks/useChatDecisions';
import { useJournalSight } from '@/hooks/useJournalSight';
import type { AgentEntry } from '@/lib/agent-entries';
import type { ArtifactResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import { needsDay } from '@/lib/day';
import { DecisionTrayContext } from '@/lib/decision-tray';
import type { TeamAgent } from '@/lib/team-agent';

type AgentThreadStartProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  // The chat with the whole team.
  main: Chat;
  entries: readonly AgentEntry[];
  artifacts: readonly ArtifactResponseDto[];
  threadId: string;
};

/** What a thread is about, as it stands in the team chat. */
export function AgentThreadStart({
  slug,
  teamId,
  agent,
  main,
  entries,
  artifacts,
  threadId,
}: AgentThreadStartProps) {
  const sight = useJournalSight();
  const { cardOf } = useChatDecisions(slug, teamId, main, []);

  return (
    // The tray of the thread holds only what the thread asks.
    <DecisionTrayContext value={null}>
      <div className="flex flex-col gap-6">
        {entries.map((entry, place) => (
          <Fragment key={entry.id}>
            {needsDay(entries[place - 1]?.at, entry.at) && (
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
              chat={main}
              entry={entry}
              artifacts={artifacts}
              continued={false}
              mood={null}
              live={null}
              threadId={threadId}
              cardOf={cardOf}
            />
          </Fragment>
        ))}
      </div>
    </DecisionTrayContext>
  );
}
