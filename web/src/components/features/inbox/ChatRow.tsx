import { MousePointer2 } from 'lucide-react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { InboxRowFrame } from '@/components/features/inbox/InboxRowFrame';
import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import { usePrefetchChatJournal } from '@/hooks/api/useChatJournal';
import { useMarkInboxChatRead } from '@/hooks/api/useMarkInboxChatRead';
import { useResolveAction } from '@/hooks/useResolveAction';
import { chatPreviewOf, type InboxChat, inboxChatPath } from '@/lib/inbox';

type ChatRowProps = {
  slug: string;
  chat: InboxChat;
};

export function ChatRow({ slug, chat }: ChatRowProps) {
  const resolve = useResolveAction(slug, chat);
  const markRead = useMarkInboxChatRead();
  const prefetch = usePrefetchChatJournal();
  // One from before every chat had an agent opens with the first of its team.
  const agent = useAgentsOfTeam(slug, chat.teamId).find(
    (each) => chat.agentId === null || each.id === chat.agentId,
  );
  const working = chat.progress !== null;

  return (
    <InboxRowFrame
      to={inboxChatPath(slug, chat.teamId, chat.id)}
      onOpen={() =>
        markRead.mutate({ slug, teamId: chat.teamId, chatId: chat.id })
      }
      onIntent={() => prefetch(chat.teamId, chat.id)}
      icon={
        agent ? (
          <AgentAvatar
            look={agent.look}
            mood={working ? 'working' : 'idle'}
            still={!working}
            small
            className="-mx-0.5 -my-1"
          />
        ) : (
          <MousePointer2
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
        )
      }
      title={chat.title}
      unread={chat.unread}
      at={chat.askedAt}
      preview={chatPreviewOf(chat)}
      resolve={resolve}
    />
  );
}
