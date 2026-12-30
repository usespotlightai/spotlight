import { type Location, useLocation } from 'react-router';

import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { AgentThreadStart } from '@/components/features/agents/AgentThreadStart';
import { OpenAgentChat } from '@/components/features/agents/OpenAgentChat';
import type { OpenChat } from '@/hooks/api/useOpenChat';
import { useReplyInThread } from '@/hooks/api/useReplyInThread';
import type { AgentThreadState } from '@/hooks/useAgentThread';
import { agentEntriesOf } from '@/lib/agent-entries';
import { justStarted, startOfThread } from '@/lib/agent-view';
import type { ArtifactResponseDto } from '@/lib/api';
import type { Chat } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { JournalDemandContext } from '@/lib/journal-demand';
import { agentPath, type TeamAgent } from '@/lib/team-agent';

type AgentThreadProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  thread: AgentThreadState;
  main: OpenChat;
  artifacts: readonly ArtifactResponseDto[];
};

/** A thread of an agent: the message it is about, if any, and the replies. */
export function AgentThread({
  slug,
  teamId,
  agent,
  thread: { id, exists, open, from },
  main,
  artifacts,
}: AgentThreadProps) {
  const location: Location<unknown> = useLocation();
  const position = startOfThread(id);
  const reply = useReplyInThread();
  const about =
    main.chat && from !== null
      ? agentEntriesOf({
          chat: main.chat,
          journals: main.journal.data ?? [],
          runs: main.journal.demand.runs,
          artifacts,
          work: false,
        }).filter((entry) => entry.origin === from)
      : [];
  const start =
    main.chat && about.length > 0 ? (
      <JournalDemandContext value={main.journal.demand}>
        <AgentThreadStart
          slug={slug}
          teamId={teamId}
          agent={agent}
          main={main.chat}
          entries={about}
          artifacts={artifacts}
          threadId={id}
        />
      </JournalDemandContext>
    ) : undefined;
  const conversation = (chat?: Chat) => (
    <AgentConversation
      slug={slug}
      teamId={teamId}
      agent={agent}
      chat={chat}
      journal={open.journal}
      artifacts={artifacts}
      start={start}
      startAt={about.at(-1)?.at}
      threadId={id}
      footer={
        <AgentComposer
          slug={slug}
          teamId={teamId}
          chat={chat}
          draftKey={`agent-thread:${agent.id}:${from ?? id}`}
          label={t('agents.threadPane.label')}
          placeholder={t('agents.threadPane.placeholder')}
          focusOnOpen={justStarted(location.state, id)}
          starting={reply.isPending}
          onStart={({ body, attachments }, restore) => {
            if (position !== null) {
              reply.mutate(
                {
                  id: crypto.randomUUID(),
                  teamId,
                  agentId: agent.id,
                  position,
                  body,
                  attachments,
                },
                { onError: restore },
              );
            }
          }}
        />
      }
    />
  );

  return exists ? (
    <OpenAgentChat open={open} teamChatPath={agentPath(slug, teamId, agent.id)}>
      {conversation}
    </OpenAgentChat>
  ) : (
    conversation()
  );
}
