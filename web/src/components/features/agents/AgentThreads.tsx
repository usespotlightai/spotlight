import { MessageSquare } from 'lucide-react';

import { AsideLink } from '@/components/features/agents/AsideLink';
import { RecentChats } from '@/components/features/agents/RecentChats';
import { useAgentThreads } from '@/hooks/api/useAgentChats';
import { NEW_THREAD, panelSearch, threadNamed } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';
import { agentPath, agentThreadPath } from '@/lib/team-agent';

type AgentThreadsProps = {
  slug: string;
  teamId: string;
  agentId: string;
  // The one that fills the page. Then another takes its place.
  threadId: string | null;
  // Whether the panel lies over the conversation, so a thread leads back to it.
  over: boolean;
  enabled: boolean;
};

/** The threads of an agent, which its whole team sees. */
export function AgentThreads({
  slug,
  teamId,
  agentId,
  threadId,
  over,
  enabled,
}: AgentThreadsProps) {
  const pageOf = (thread: string) =>
    agentThreadPath(slug, teamId, agentId, thread);
  const pathOf = (thread: string) =>
    threadId === null
      ? `${agentPath(slug, teamId, agentId)}${panelSearch({ about: over, thread })}`
      : pageOf(thread);

  const list = useAgentThreads(teamId, agentId, enabled);
  const threads = list.data ?? [];

  return (
    <RecentChats
      title={t('agents.agentAside.threads')}
      icon={MessageSquare}
      list={list}
      start={{
        to: pathOf(NEW_THREAD),
        label: t('agents.agentAside.newThread'),
        current: threadId === NEW_THREAD,
        tab: pageOf(NEW_THREAD),
      }}
      older={t('agents.agentAside.olderThreads')}
      empty={t('agents.agentAside.noThreads')}
      what={t('agents.agentAside.threadsLoadErrorSubject')}
    >
      {(thread) => (
        <AsideLink
          key={thread.id}
          to={pathOf(thread.id)}
          tab={{ path: pageOf(thread.id), title: thread.title }}
          current={
            threadId !== null && thread === threadNamed(threads, threadId)
          }
          unread={thread.unread || thread.waitingForYou}
          trailing={since(thread.updatedAt)}
        >
          {thread.title}
        </AsideLink>
      )}
    </RecentChats>
  );
}
