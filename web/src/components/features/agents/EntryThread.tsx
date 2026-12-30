import { ReplyLink } from '@/components/features/agents/ReplyLink';
import { ThreadReplies } from '@/components/features/agents/ThreadReplies';
import type { AgentEntry } from '@/lib/agent-entries';
import { newThreadId } from '@/lib/agent-view';
import type { ChatSummaryResponseDto } from '@/lib/api';
import { namesOf } from '@/lib/people-list';
import { agentThreadPath, type TeamAgent } from '@/lib/team-agent';

type EntryThreadProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  entry: AgentEntry;
  // Absent where a reply cannot start a thread.
  threads: readonly ChatSummaryResponseDto[] | undefined;
  // By message, the last entry about it, which its thread shows below.
  places: ReadonlyMap<number, string>;
};

/** The way from an entry to its thread, or to start one. */
export function EntryThread({
  slug,
  teamId,
  agent,
  entry,
  threads,
  places,
}: EntryThreadProps) {
  const { origin } = entry;

  if (threads === undefined || origin === null) {
    return null;
  }

  const pageOf = (id: string) => agentThreadPath(slug, teamId, agent.id, id);
  const thread = threads.find((each) => each.startedFrom === origin);

  if (thread) {
    return (
      places.get(origin) === entry.id && (
        <ThreadReplies thread={thread} page={pageOf(thread.id)} />
      )
    );
  }

  return (
    <ReplyLink
      position={origin}
      page={pageOf(newThreadId(origin))}
      author={
        entry.kind === 'person' && entry.signature
          ? namesOf([entry.signature])
          : agent.name
      }
      at={entry.at}
      className={
        entry.kind === 'agent' ? 'top-0 right-0' : 'right-0 bottom-1.5'
      }
    />
  );
}
