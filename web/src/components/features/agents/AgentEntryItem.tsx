import { GitMerge } from 'lucide-react';

import { AgentText } from '@/components/features/agent/AgentText';
import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentTasks } from '@/components/features/agents/AgentTasks';
import { ArtifactCard } from '@/components/features/agents/ArtifactCard';
import { ReplyLink } from '@/components/features/agents/ReplyLink';
import { ThreadReplies } from '@/components/features/agents/ThreadReplies';
import { PersonMessage } from '@/components/features/inbox/conversation/PersonMessage';
import type { AgentMood } from '@/lib/agent-avatar';
import {
  type AgentArtifact,
  type AgentEntry,
  type AgentThread,
  timeOf,
} from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentEntryItemProps = {
  slug: string;
  teamId: string;
  entry: AgentEntry;
  artifacts: readonly AgentArtifact[];
  // Whether the same agent wrote the entry above, so its name need not repeat.
  continued: boolean;
  // How the agent is now, where this is its latest message.
  mood: AgentMood | null;
  // Absent where a reply cannot start a thread.
  threads?: readonly AgentThread[];
  threadId?: string;
};

export function AgentEntryItem({
  slug,
  teamId,
  entry,
  artifacts,
  continued,
  mood,
  threads,
  threadId,
}: AgentEntryItemProps) {
  if (entry.kind === 'happened') {
    return (
      <p className="flex items-center gap-2 text-muted-foreground text-xs">
        <GitMerge aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0">{entry.body}</span>
        <time dateTime={entry.at} className="ml-auto shrink-0">
          {timeOf(entry.at)}
        </time>
      </p>
    );
  }

  const thread = threads?.find((each) => each.entryId === entry.id);
  const canStart = threads !== undefined && !thread;

  if (entry.kind === 'person') {
    return (
      <div className="group/entry flex flex-col gap-1.5">
        <div className="relative -mx-3">
          <PersonMessage
            body={entry.body}
            attachments={[]}
            authors={[entry.person]}
          />
          {canStart && (
            <ReplyLink
              entryId={entry.id}
              author={entry.person.name}
              at={entry.at}
              className="right-3 bottom-1.5"
            />
          )}
        </div>
        {thread && <ThreadReplies thread={thread} />}
      </div>
    );
  }

  const { agent } = entry;

  return (
    <article className="group/entry relative flex flex-col gap-1.5">
      {!continued && (
        <header className="flex items-center gap-2 text-xs">
          <AgentAvatar
            look={agent.look}
            mood={mood ?? 'idle'}
            still={mood === null}
            small
            className="size-6 -ml-0.5"
          />
          <span className="font-medium text-foreground text-sm">
            {agent.name}
          </span>
          <time dateTime={entry.at} className="text-muted-foreground">
            {timeOf(entry.at)}
          </time>
        </header>
      )}

      <div className={cn(continued && canStart && 'pr-8')}>
        <AgentText text={entry.body} />
      </div>

      {entry.tasks && (
        <AgentTasks slug={slug} teamId={teamId} tasks={entry.tasks} />
      )}

      {entry.published?.map(({ artifactId, version }) => {
        const artifact = artifacts.find((each) => each.id === artifactId);

        return (
          artifact && (
            <ArtifactCard
              key={artifactId}
              artifact={artifact}
              version={version}
              threadId={threadId}
            />
          )
        );
      })}

      {thread && <ThreadReplies thread={thread} />}
      {canStart && (
        <ReplyLink
          entryId={entry.id}
          author={agent.name}
          at={entry.at}
          className="top-0 right-0"
        />
      )}
    </article>
  );
}
