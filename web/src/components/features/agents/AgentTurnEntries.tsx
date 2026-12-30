import type { ComponentProps, ReactNode } from 'react';

import { AgentEntryItem } from '@/components/features/agents/AgentEntryItem';
import { EntryDay } from '@/components/features/agents/EntryDay';
import { EntryThread } from '@/components/features/agents/EntryThread';
import type { useJournalSight } from '@/hooks/useJournalSight';
import type { AgentEntry, AgentTurn } from '@/lib/agent-entries';
import { STICKY_AT_TOP } from '@/lib/inbox';
import { cn } from '@/lib/utils';

// What a person tabs to does not end up behind the message at the top.
const CLEAR_OF_TOP =
  '@xl/pane:[&>:not([data-pinned])_:is(a,button)]:scroll-mt-48';

type AgentTurnEntriesProps = Pick<
  ComponentProps<typeof AgentEntryItem>,
  | 'slug'
  | 'teamId'
  | 'agent'
  | 'chat'
  | 'artifacts'
  | 'live'
  | 'threadId'
  | 'cardOf'
> &
  Pick<ComponentProps<typeof EntryThread>, 'threads' | 'places'> & {
    turn: AgentTurn;
    sight: ReturnType<typeof useJournalSight>;
    // The entry that shows how the agent feels while it rests.
    resting: AgentEntry | undefined;
    children: ReactNode;
  };

/** A message in a conversation with a named agent, with its answer below it. */
export function AgentTurnEntries({
  turn: { entries, newDay },
  sight,
  resting,
  threads,
  places,
  children,
  ...shared
}: AgentTurnEntriesProps) {
  const { slug, teamId, agent } = shared;

  return (
    <section className={cn('flex flex-col gap-6', CLEAR_OF_TOP)}>
      {newDay && <EntryDay entry={entries[0]} />}

      {entries.map((entry, place) => {
        const item = (
          <AgentEntryItem
            key={entry.id}
            ref={
              entry.kind === 'agent' && entry.runId !== null
                ? sight([entry.runId])
                : undefined
            }
            {...shared}
            entry={entry}
            continued={entries[place - 1]?.kind === 'agent'}
            mood={entry === resting ? agent.mood : null}
          >
            <EntryThread
              slug={slug}
              teamId={teamId}
              agent={agent}
              entry={entry}
              threads={threads}
              places={places}
            />
          </AgentEntryItem>
        );

        return entry.kind === 'person' ? (
          <div
            key={entry.id}
            data-pinned
            className={cn(STICKY_AT_TOP, '-mt-2 px-3')}
          >
            {item}
          </div>
        ) : (
          item
        );
      })}

      {children}
    </section>
  );
}
