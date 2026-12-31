import { Lock } from 'lucide-react';

import { AsideLink } from '@/components/features/agents/AsideLink';
import { RecentChats } from '@/components/features/agents/RecentChats';
import { usePrivateChats } from '@/hooks/api/useAgentChats';
import { t } from '@/lib/i18n';
import { agentChatPath, NEW_CHAT } from '@/lib/team-agent';

type PrivateChatsProps = {
  slug: string;
  teamId: string;
  agentId: string;
  // The one that is open.
  chatId: string | null;
  enabled: boolean;
};

/** The viewer's own chats with an agent. */
export function PrivateChats({
  slug,
  teamId,
  agentId,
  chatId,
  enabled,
}: PrivateChatsProps) {
  return (
    <RecentChats
      title={t('agents.agentAside.privateChats')}
      icon={Lock}
      list={usePrivateChats(teamId, agentId, enabled)}
      start={{
        to: agentChatPath(slug, teamId, agentId, NEW_CHAT),
        label: t('agents.agentAside.newChat'),
        current: chatId === NEW_CHAT,
        tab: agentChatPath(slug, teamId, agentId, NEW_CHAT),
      }}
      older={t('agents.agentAside.olderChats')}
      empty={t('agents.agentAside.noPrivateChats')}
      what={t('agents.agentAside.chatsLoadErrorSubject')}
    >
      {(chat) => (
        <AsideLink
          key={chat.id}
          to={agentChatPath(slug, teamId, agentId, chat.id)}
          tab={{
            path: agentChatPath(slug, teamId, agentId, chat.id),
            title: chat.title,
          }}
          current={chatId === chat.id}
          unread={chat.unread || chat.waitingForYou}
        >
          {chat.title}
        </AsideLink>
      )}
    </RecentChats>
  );
}
