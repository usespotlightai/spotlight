import { AgentAside } from '@/components/features/agents/AgentAside';
import type { SendToAgent } from '@/components/features/agents/AgentComposer';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { AgentThreadPane } from '@/components/features/agents/AgentThreadPane';
import { ArtifactPane } from '@/components/features/agents/ArtifactPane';
import type { AgentView } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import type { AgentPageData } from '@/lib/team-agent';

type AgentPanelViewProps = {
  slug: string;
  teamId: string;
  data: AgentPageData;
  view: AgentView;
  chatId: string | null;
  inSettings: boolean;
  // Whether the panel lies over the conversation.
  over: boolean;
  backTo: string | null;
  onLeave: () => void;
  onReply: (entryId: string, ...sent: Parameters<SendToAgent>) => void;
};

export function AgentPanelView({
  slug,
  teamId,
  data,
  view,
  chatId,
  inSettings,
  over,
  backTo,
  onLeave,
  onReply,
}: AgentPanelViewProps) {
  if (view.kind === 'details') {
    return (
      <>
        {over && (
          <AgentPanelHeader
            title={t('agents.agentPage.about', { name: data.agent.name })}
            backTo={null}
            onLeave={onLeave}
          />
        )}
        <AgentAside
          slug={slug}
          teamId={teamId}
          data={data}
          chatId={chatId}
          inSettings={inSettings}
          over={over}
        />
      </>
    );
  }

  if (view.kind === 'artifact') {
    return (
      <ArtifactPane
        key={view.id}
        teamId={teamId}
        artifactId={view.id}
        known={data.artifacts.find((each) => each.id === view.id)}
        backTo={backTo}
        onLeave={onLeave}
      />
    );
  }

  const start = data.entries.find((entry) => entry.id === view.id);

  return (
    start && (
      <AgentThreadPane
        slug={slug}
        teamId={teamId}
        data={data}
        start={start}
        backTo={backTo}
        onSend={(...sent) => onReply(start.id, ...sent)}
        onLeave={onLeave}
      />
    )
  );
}
