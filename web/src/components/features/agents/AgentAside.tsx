import {
  Crosshair,
  File,
  MessageSquare,
  MessagesSquare,
  NotebookText,
  Settings2,
} from 'lucide-react';

import { AgentActivity } from '@/components/features/agents/AgentActivity';
import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { AgentPlans } from '@/components/features/agents/AgentPlans';
import { AsideLink } from '@/components/features/agents/AsideLink';
import { AsideList } from '@/components/features/agents/AsideList';
import { PrivateChats } from '@/components/features/agents/PrivateChats';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAgentThreads } from '@/hooks/api/useAgentChats';
import { useArtifacts } from '@/hooks/api/useArtifacts';
import { useGoals } from '@/hooks/api/useGoals';
import { panelSearch } from '@/lib/agent-view';
import { awaitsDecision, goalStatusOf } from '@/lib/goal';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';
import { since } from '@/lib/since';
import { agentPath, agentSettingsPath, type TeamAgent } from '@/lib/team-agent';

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

  const teamGoals = useGoals(onTeam === true ? teamId : undefined);
  const goals = (teamGoals.data ?? []).filter(
    (goal) => goal.agentId === agent.id && goal.state !== 'dismissed',
  );

  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="flex flex-col gap-6 px-5 pt-5 pb-6"
    >
      <div className="flex items-center gap-1">
        {/* Its shape has room to turn, so it goes out to line up with the icons below. */}
        <AgentAvatar
          look={agent.look}
          mood={agent.mood}
          attentive
          className="-ml-2 size-14 shrink-0"
        />
        <div className="flex min-w-0 flex-col">
          <h2
            title={agent.name}
            className="truncate font-medium text-base text-foreground"
          >
            {agent.name}
          </h2>
          <AgentActivity agent={agent} />
        </div>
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

          {(failed(teamGoals) || goals.length > 0) && (
            <AsideList
              title={t('agents.agentAside.goals')}
              icon={Crosshair}
              what={t('agents.agentAside.goalsLoadErrorSubject')}
              query={teamGoals}
            >
              {goals.map((goal) => (
                <AsideLink
                  key={goal.id}
                  to={{ search: panelSearch({ about: over, goal: goal.id }) }}
                  unread={goal.canDecide && awaitsDecision(goal)}
                  trailing={goalStatusOf(goal)}
                >
                  {goal.title}
                </AsideLink>
              ))}
            </AsideList>
          )}

          <AsideList
            title={t('agents.agentAside.artifacts')}
            icon={File}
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
                trailing={since(artifact.versions[0].publishedAt)}
              >
                {artifact.title}
              </AsideLink>
            ))}
          </AsideList>

          {(failed(threads) || (threads.data ?? []).length > 0) && (
            <AsideList
              title={t('agents.agentAside.threads')}
              icon={MessageSquare}
              what={t('agents.agentAside.threadsLoadErrorSubject')}
              query={threads}
            >
              {(threads.data ?? []).map((thread) => (
                <AsideLink
                  key={thread.id}
                  to={`${agentPath(slug, teamId, agent.id)}${panelSearch({ about: over, thread: thread.id })}`}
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
