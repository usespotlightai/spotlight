import {
  File,
  MessageSquare,
  MessagesSquare,
  NotebookText,
  Settings2,
} from 'lucide-react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentPlans } from '@/components/features/agents/AgentPlans';
import { AsideLink } from '@/components/features/agents/AsideLink';
import { AsideList } from '@/components/features/agents/AsideList';
import { PrivateChats } from '@/components/features/agents/PrivateChats';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAgentThreads } from '@/hooks/api/useAgentChats';
import { useArtifacts } from '@/hooks/api/useArtifacts';
import { panelSearch } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';
import { since } from '@/lib/since';
import {
  agentPath,
  agentSettingsPath,
  doingOf,
  type TeamAgent,
} from '@/lib/team-agent';

type AgentAsideProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  // Only its team sees its chats, artifacts and notebook. Undefined until known.
  onTeam: boolean | undefined;
  chatId: string | null;
  inSettings: boolean;
  // Whether it lies over the conversation, so what it opens leads back to it.
  over: boolean;
};

export function AgentAside({
  slug,
  teamId,
  agent,
  onTeam,
  chatId,
  inSettings,
  over,
}: AgentAsideProps) {
  const threads = useAgentThreads(teamId, agent.id, onTeam === true);
  const artifacts = useArtifacts(onTeam === true ? teamId : undefined, {
    agent: agent.id,
  });

  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="flex flex-col gap-6 px-5 pt-5 pb-6"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <AgentAvatar look={agent.look} mood={agent.mood} className="size-20" />
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium text-base text-foreground">
            {agent.name}
          </h2>
          {agent.role !== '' && (
            <p className="text-muted-foreground text-sm">{agent.role}</p>
          )}
        </div>
        <p
          title={doingOf(agent)}
          className="max-w-full truncate rounded-full bg-muted px-2.5 py-1 text-foreground text-xs"
        >
          {doingOf(agent)}
        </p>
      </div>

      <ul className="flex flex-col gap-0.5">
        <AsideLink
          to={agentPath(slug, teamId, agent.id)}
          icon={MessagesSquare}
          current={chatId === null && !inSettings}
          unread={agent.unread}
        >
          {t('agents.agentAside.teamConversation')}
        </AsideLink>
        {onTeam !== false && (
          <AsideLink
            to={{ search: panelSearch({ about: over, notebook: true }) }}
            icon={NotebookText}
          >
            {t('agents.agentAside.notebook')}
          </AsideLink>
        )}
        <AsideLink
          to={agentSettingsPath(slug, teamId, agent.id)}
          icon={Settings2}
          current={inSettings}
        >
          {t('agents.agentAside.settings')}
        </AsideLink>
      </ul>

      {onTeam !== false && (
        <>
          <PrivateChats
            slug={slug}
            teamId={teamId}
            agentId={agent.id}
            chatId={chatId}
            enabled={onTeam === true}
          />

          <AsideList
            title={t('agents.agentAside.artifacts')}
            what={t('agents.agentAside.artifactsLoadErrorSubject')}
            query={artifacts}
            empty={t('agents.agentAside.noArtifacts')}
          >
            {(artifacts.data ?? []).map((artifact) => (
              <AsideLink
                key={artifact.id}
                to={{
                  search: panelSearch({ about: over, artifact: artifact.id }),
                }}
                icon={File}
                trailing={since(artifact.versions[0].publishedAt)}
              >
                {artifact.title}
              </AsideLink>
            ))}
          </AsideList>

          {(failed(threads) || (threads.data ?? []).length > 0) && (
            <AsideList
              title={t('agents.agentAside.threads')}
              what={t('agents.agentAside.threadsLoadErrorSubject')}
              query={threads}
            >
              {(threads.data ?? []).map((thread) => (
                <AsideLink
                  key={thread.id}
                  to={`${agentPath(slug, teamId, agent.id)}${panelSearch({ about: over, thread: thread.id })}`}
                  icon={MessageSquare}
                  unread={thread.unread || thread.waitingForYou}
                  trailing={since(thread.updatedAt)}
                >
                  {thread.title}
                </AsideLink>
              ))}
            </AsideList>
          )}
        </>
      )}

      <AgentPlans agentId={agent.id} />
    </ScrollArea>
  );
}
