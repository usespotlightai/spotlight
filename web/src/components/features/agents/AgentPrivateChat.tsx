import { ChatComposer } from '@/components/features/agent/ChatComposer';
import { ChatThread } from '@/components/features/agent/ChatThread';
import { RepliesLost } from '@/components/features/agent/RepliesLost';
import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { OpenAgentChat } from '@/components/features/agents/OpenAgentChat';
import type { OpenChat } from '@/hooks/api/useOpenChat';
import type { ArtifactResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { JournalDemandContext } from '@/lib/journal-demand';
import { agentPath, type TeamAgent } from '@/lib/team-agent';

type AgentPrivateChatProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  open: OpenChat;
  artifacts: readonly ArtifactResponseDto[];
};

export function AgentPrivateChat({
  slug,
  teamId,
  agent,
  open,
  artifacts,
}: AgentPrivateChatProps) {
  const { journal } = open;
  const message = t('agents.agentPage.privatePlaceholder', {
    name: agent.name,
  });

  return (
    <OpenAgentChat
      signed={false}
      open={open}
      teamChatPath={agentPath(slug, teamId, agent.id)}
    >
      {(chat) =>
        chat.agentId === null ? (
          // From before the team had named agents: it has a model of its own.
          <JournalDemandContext value={journal.demand}>
            <div className="flex min-w-0 flex-1 flex-col">
              <ChatThread
                slug={slug}
                teamId={teamId}
                chat={chat}
                journals={journal.data ?? []}
                runs={journal.demand.runs}
                notice={<RepliesLost journal={journal} />}
                footer={
                  <ChatComposer slug={slug} teamId={teamId} chat={chat} />
                }
              />
            </div>
          </JournalDemandContext>
        ) : (
          <AgentConversation
            slug={slug}
            teamId={teamId}
            agent={agent}
            chat={chat}
            journal={journal}
            artifacts={artifacts}
            footer={
              <AgentComposer
                slug={slug}
                teamId={teamId}
                chat={chat}
                draftKey={`agent:${agent.id}:${chat.id}`}
                label={message}
                placeholder={message}
              />
            }
          />
        )
      }
    </OpenAgentChat>
  );
}
