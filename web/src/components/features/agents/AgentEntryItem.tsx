import type { ReactNode, Ref } from 'react';

import { ChatMomentItem } from '@/components/features/agent/ChatMomentItem';
import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentTaskCard } from '@/components/features/agents/AgentTaskCard';
import { ArtifactCard } from '@/components/features/agents/ArtifactCard';
import { PersonEntry } from '@/components/features/agents/PersonEntry';
import { RunGoals } from '@/components/features/agents/RunGoals';
import { MessageHeader } from '@/components/shared/MessageHeader';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import type { useChatDecisions } from '@/hooks/useChatDecisions';
import type { AgentMood } from '@/lib/agent-avatar';
import type { AgentEntry, AgentMoment } from '@/lib/agent-entries';
import type { ArtifactResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { agentChatPath, type TeamAgent } from '@/lib/team-agent';

type AgentEntryItemProps = {
  ref?: Ref<HTMLElement>;
  slug: string;
  teamId: string;
  agent: TeamAgent;
  chat: Chat;
  entry: AgentEntry;
  artifacts: readonly ArtifactResponseDto[];
  // Whether the agent wrote the entry above, so its name need not repeat.
  continued: boolean;
  // How the agent is now, where this is its latest message.
  mood: AgentMood | null;
  // What it does right now, if that is in this entry.
  live: AgentMoment | null;
  // The thread it is shown in, if any.
  threadId?: string;
  cardOf: ReturnType<typeof useChatDecisions>['cardOf'];
  // The way to its thread, or to start one.
  children?: ReactNode;
};

export function AgentEntryItem({
  ref,
  slug,
  teamId,
  agent,
  chat,
  entry,
  artifacts,
  continued,
  mood,
  live,
  threadId,
  cardOf,
  children,
}: AgentEntryItemProps) {
  if (entry.kind === 'line') {
    return (
      <ChatMomentItem
        slug={slug}
        teamId={teamId}
        chat={chat}
        moment={entry.moment}
        live={false}
        cardOf={cardOf}
      />
    );
  }

  if (entry.kind !== 'agent') {
    return (
      <PersonEntry slug={slug} teamId={teamId} chat={chat} entry={entry}>
        {children}
      </PersonEntry>
    );
  }

  const endedTasks = new Set(
    chat.messages.map((message) => message.taskEnding?.taskId),
  );

  return (
    <article ref={ref} className="group/entry relative flex flex-col gap-3">
      {!continued && (
        <MessageHeader
          className="-mb-1.5"
          avatar={
            <AgentAvatar
              look={agent.look}
              mood={mood ?? 'idle'}
              still={mood === null}
              small
              className="size-6 -ml-0.5"
            />
          }
          name={agent.name}
          at={entry.at}
        />
      )}

      {entry.moments.map((moment) =>
        moment.kind === 'proposed' && moment.proposal.taskId !== null ? (
          <AgentTaskCard
            key={moment.key}
            slug={slug}
            teamId={teamId}
            taskId={moment.proposal.taskId}
            proposal={moment.proposal}
            ended={endedTasks.has(moment.proposal.taskId)}
          />
        ) : moment.kind === 'pending' && chat.scope !== 'private' ? (
          <LoadingStatus
            key={moment.key}
            label={t('agents.agentEntry.loading', { name: agent.name })}
          >
            <SkeletonLine className="w-4/5 text-sm leading-6" />
            <SkeletonLine className="w-3/5 text-sm leading-6" />
          </LoadingStatus>
        ) : (
          <ChatMomentItem
            key={moment.key}
            slug={slug}
            teamId={teamId}
            chat={chat}
            moment={moment}
            live={moment === live}
            cardOf={cardOf}
          />
        ),
      )}

      {entry.published.map(({ artifactId, version }) => {
        const artifact = artifacts.find((each) => each.id === artifactId);

        return (
          artifact && (
            <ArtifactCard
              key={artifactId}
              artifact={artifact}
              version={version}
              pageAt={
                chat.scope === 'private'
                  ? agentChatPath(slug, teamId, agent.id, chat.id)
                  : undefined
              }
              threadId={threadId}
            />
          )
        );
      })}

      {entry.endsRun && entry.runId !== null && chat.scope !== 'private' && (
        <RunGoals
          teamId={teamId}
          runId={entry.runId}
          name={agent.name}
          threadId={threadId}
        />
      )}

      {children}
    </article>
  );
}
