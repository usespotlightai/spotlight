import type { UseQueryResult } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useLocation } from 'react-router';

import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { AgentConversation } from '@/components/features/agents/AgentConversation';
import { AgentNewChat } from '@/components/features/agents/AgentNewChat';
import { AgentPrivateChat } from '@/components/features/agents/AgentPrivateChat';
import { AgentSettingsPane } from '@/components/features/agents/AgentSettingsPane';
import { AgentThreadPage } from '@/components/features/agents/AgentThreadPage';
import { OpenAgentChat } from '@/components/features/agents/OpenAgentChat';
import { ToChatPlace } from '@/components/features/agents/ToChatPlace';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import type { OpenChat } from '@/hooks/api/useOpenChat';
import type { ArtifactResponseDto, ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import type { Team } from '@/lib/team';
import { agentPath, NEW_CHAT, type TeamAgent } from '@/lib/team-agent';

type AgentMainProps = {
  slug: string;
  team: Team;
  agent: TeamAgent;
  chatId?: string;
  threadId?: string;
  inSettings: boolean;
  mainChat: UseQueryResult<string | null>;
  main: OpenChat;
  // The chat that the address names, if any.
  own: OpenChat;
  threads: readonly ChatSummaryResponseDto[];
  artifacts: readonly ArtifactResponseDto[];
};

/** What the page of an agent shows beside its panel: a chat, or its settings. */
export function AgentMain({
  slug,
  team,
  agent,
  chatId,
  threadId,
  inSettings,
  mainChat,
  main,
  own,
  threads,
  artifacts,
}: AgentMainProps) {
  const location = useLocation();
  const message = t('agents.agentPage.placeholder', { name: agent.name });

  if (inSettings) {
    return <AgentSettingsPane key={agent.id} slug={slug} agentId={agent.id} />;
  }

  if (mainChat.data === null) {
    return (
      <Notice>
        <EmptyState
          icon={Lock}
          title={t('agents.agentPage.notOnTeam', { team: team.name })}
        >
          {t('agents.agentPage.notOnTeamDescription', { name: agent.name })}
        </EmptyState>
      </Notice>
    );
  }

  if (chatId === NEW_CHAT) {
    return (
      <AgentNewChat
        key={`${agent.id}:${location.key}`}
        slug={slug}
        teamId={team.id}
        agent={agent}
      />
    );
  }

  if (own.chat && own.chat.scope !== 'private') {
    return (
      <ToChatPlace slug={slug} teamId={team.id} agent={agent} chat={own.chat} />
    );
  }

  if (nonEmpty(chatId)) {
    return (
      <AgentPrivateChat
        key={chatId}
        slug={slug}
        teamId={team.id}
        agent={agent}
        open={own}
        artifacts={artifacts}
      />
    );
  }

  if (nonEmpty(threadId)) {
    return (
      <AgentThreadPage
        slug={slug}
        teamId={team.id}
        agent={agent}
        id={threadId}
        main={main}
        threads={threads}
        artifacts={artifacts}
      />
    );
  }

  if (failed(mainChat)) {
    return (
      <Notice>
        <CouldNotLoad
          what={t('agents.agentPage.chatLoadErrorSubject')}
          retrying={mainChat.isFetching}
          onRetry={() => void mainChat.refetch()}
        />
      </Notice>
    );
  }

  return (
    <OpenAgentChat
      key={agent.id}
      open={main}
      teamChatPath={agentPath(slug, team.id, agent.id)}
    >
      {(chat) => (
        <AgentConversation
          slug={slug}
          teamId={team.id}
          agent={agent}
          chat={chat}
          journal={main.journal}
          artifacts={artifacts}
          threads={threads}
          footer={
            <AgentComposer
              slug={slug}
              teamId={team.id}
              chat={chat}
              draftKey={`agent:${agent.id}:team`}
              label={message}
              placeholder={message}
            />
          }
        />
      )}
    </OpenAgentChat>
  );
}
