import { History, Lock, Plus } from 'lucide-react';
import { useState } from 'react';

import { AsideLink } from '@/components/features/agents/AsideLink';
import { AsideList } from '@/components/features/agents/AsideList';
import { usePrivateChats } from '@/hooks/api/useAgentChats';
import { t } from '@/lib/i18n';
import { agentChatPath, NEW_CHAT } from '@/lib/team-agent';

const SHOWN_FIRST = 5;

type PrivateChatsProps = {
  slug: string;
  teamId: string;
  agentId: string;
  // The one that is open.
  chatId: string | null;
  enabled: boolean;
};

/** The viewer's own chats with an agent. The newest show first. */
export function PrivateChats({
  slug,
  teamId,
  agentId,
  chatId,
  enabled,
}: PrivateChatsProps) {
  const [older, setOlder] = useState(false);
  const list = usePrivateChats(teamId, agentId, enabled);
  const chats = list.data ?? [];
  const shown = older ? chats : chats.slice(0, SHOWN_FIRST);
  const more = older ? list.more.available : chats.length > shown.length;

  return (
    <AsideList
      title={t('agents.agentAside.privateChats')}
      what={t('agents.agentAside.chatsLoadErrorSubject')}
      query={list}
      footer={
        <>
          {more && (
            <li>
              <button
                type="button"
                disabled={list.more.loading}
                onClick={() => (older ? list.more.load() : setOlder(true))}
                className="-mx-2 flex h-7 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
              >
                <History aria-hidden className="size-3.5 shrink-0" />
                {t('agents.agentAside.olderChats')}
              </button>
            </li>
          )}
          <AsideLink
            to={agentChatPath(slug, teamId, agentId, NEW_CHAT)}
            icon={Plus}
            current={chatId === NEW_CHAT}
          >
            {t('agents.agentAside.newChat')}
          </AsideLink>
        </>
      }
    >
      {shown.map((chat) => (
        <AsideLink
          key={chat.id}
          to={agentChatPath(slug, teamId, agentId, chat.id)}
          icon={Lock}
          current={chatId === chat.id}
          unread={chat.unread || chat.waitingForYou}
        >
          {chat.title}
        </AsideLink>
      ))}
    </AsideList>
  );
}
