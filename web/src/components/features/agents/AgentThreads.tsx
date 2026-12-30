import { MessageSquare } from 'lucide-react';

import { AsideLink } from '@/components/features/agents/AsideLink';
import { RecentChats } from '@/components/features/agents/RecentChats';
import { useAgentThreads } from '@/hooks/api/useAgentChats';
import { NEW_THREAD, panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import { agentPath } from '@/lib/team-agent';

type AgentThreadsProps = {
  slug: string;
  teamId: string;
  agentId: string;
  // Whether the panel lies over the conversation, so a thread leads back to it.
  over: boolean;
  enabled: boolean;
};

/** The threads of an agent, which its whole team sees. */
export function AgentThreads({
  slug,
  teamId,
  agentId,
  over,
  enabled,
}: AgentThreadsProps) {
  const pathOf = (thread: string) =>
    `${agentPath(slug, teamId, agentId)}${panelSearch({ about: over, thread })}`;

  return (
    <RecentChats
      title={t('agents.agentAside.threads')}
      icon={MessageSquare}
      list={useAgentThreads(teamId, agentId, enabled)}
      start={{
        to: pathOf(NEW_THREAD),
        label: t('agents.agentAside.newThread'),
      }}
      older={t('agents.agentAside.olderThreads')}
      empty={t('agents.agentAside.noThreads')}
      what={t('agents.agentAside.threadsLoadErrorSubject')}
    >
      {(thread) => (
        <AsideLink
          key={thread.id}
          to={pathOf(thread.id)}
          unread={thread.unread || thread.waitingForYou}
          trailing={since(thread.updatedAt)}
        >
          {thread.title}
        </AsideLink>
      )}
    </RecentChats>
  );
}
