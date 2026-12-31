import { AgentAside } from '@/components/features/agents/AgentAside';
import { AgentNewThreadPane } from '@/components/features/agents/AgentNewThreadPane';
import { AgentNotebook } from '@/components/features/agents/AgentNotebook';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { AgentThreadPane } from '@/components/features/agents/AgentThreadPane';
import { ArtifactPane } from '@/components/features/agents/ArtifactPane';
import { GoalPane } from '@/components/features/agents/GoalPane';
import type { OpenChat } from '@/hooks/api/useOpenChat';
import { type AgentView, NEW_THREAD } from '@/lib/agent-view';
import type { ArtifactResponseDto, ChatSummaryResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

type AgentPanelViewProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  view: AgentView;
  // Whether the viewer is on its team, and so sees more than its settings. Undefined until known.
  onTeam: boolean | undefined;
  main: OpenChat;
  threads: readonly ChatSummaryResponseDto[];
  artifacts: readonly ArtifactResponseDto[];
  chatId: string | null;
  // The thread that fills the page, if any.
  threadId: string | null;
  inSettings: boolean;
  // Whether the panel lies over the conversation.
  over: boolean;
  backTo: string | null;
  onLeave: () => void;
};

export function AgentPanelView({
  slug,
  teamId,
  agent,
  view,
  onTeam,
  main,
  threads,
  artifacts,
  chatId,
  threadId,
  inSettings,
  over,
  backTo,
  onLeave,
}: AgentPanelViewProps) {
  switch (view.kind) {
    case 'details':
      return (
        <>
          {over && (
            <AgentPanelHeader
              title={t('agents.agentPage.about', { name: agent.name })}
              backTo={null}
              onLeave={onLeave}
            />
          )}
          <AgentAside
            slug={slug}
            teamId={teamId}
            agent={agent}
            onTeam={onTeam}
            chatId={chatId}
            threadId={threadId}
            inSettings={inSettings}
            over={over}
          />
        </>
      );
    case 'notebook':
      return (
        <AgentNotebook
          teamId={teamId}
          agent={agent}
          backTo={backTo}
          onLeave={onLeave}
        />
      );
    case 'artifact':
      return (
        <ArtifactPane
          key={view.id}
          teamId={teamId}
          artifactId={view.id}
          known={artifacts.find((each) => each.id === view.id)}
          backTo={backTo}
          onLeave={onLeave}
        />
      );
    case 'goal':
      return (
        <GoalPane
          key={view.id}
          slug={slug}
          teamId={teamId}
          agent={agent}
          goalId={view.id}
          backTo={backTo}
          onLeave={onLeave}
        />
      );
    case 'thread':
      return view.id === NEW_THREAD ? (
        <AgentNewThreadPane
          slug={slug}
          teamId={teamId}
          agent={agent}
          backTo={backTo}
          onLeave={onLeave}
        />
      ) : (
        <AgentThreadPane
          key={view.id}
          slug={slug}
          teamId={teamId}
          agent={agent}
          id={view.id}
          main={main}
          threads={threads}
          artifacts={artifacts}
          backTo={backTo}
          onLeave={onLeave}
        />
      );
  }
}
