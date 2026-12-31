import { type Location, Navigate, useLocation, useParams } from 'react-router';

import { AgentChatSkeleton } from '@/components/features/agent/AgentChatSkeleton';
import { ChatNotLoaded } from '@/components/features/agent/ChatNotLoaded';
import { useAgents } from '@/hooks/api/useAgents';
import { useChat } from '@/hooks/api/useChat';
import { useAgentChatTrail } from '@/hooks/useAgentChatTrail';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import { useTabTitle } from '@/lib/tab-title';
import { teamPath } from '@/lib/team';
import { chatWithAgentPath, firstAgentPath } from '@/lib/team-agent';

/** Leads from the address of a chat to where it is at its agent. */
export function AgentChat() {
  const { slug, teamId, chatId } = useParams();
  const location: Location<unknown> = useLocation();
  const chat = useChat(teamId, chatId);
  const agents = useAgents(slug);
  const trail = useAgentChatTrail(slug, teamId);

  useTabTitle(t('pages.agentChat.title'));

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  const lost = [chat, agents].find((query) => failed(query));

  if (lost) {
    return (
      <ChatNotLoaded
        error={chat.error}
        teamAt={teamPath(slug, teamId)}
        trail={trail}
        retrying={lost.isFetching}
        onRetry={() => void lost.refetch()}
      />
    );
  }

  if (!chat.data || !agents.data) {
    return <AgentChatSkeleton />;
  }

  const first = agents.data.find((each) => each.teamId === teamId);

  return (
    <Navigate
      replace
      to={
        chatWithAgentPath(slug, chat.data, teamId, first?.id) ??
        firstAgentPath(slug, teamId)
      }
      state={location.state}
    />
  );
}
