import { useMatch, useParams } from 'react-router';

import { AgentPage } from '@/components/features/agents/AgentPage';
import { AgentPageSkeleton } from '@/components/features/agents/AgentPageSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { NotFound } from '@/components/shared/NotFound';
import { PageNotice } from '@/components/shared/PageNotice';
import { useAgents, useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { agentsPath } from '@/lib/team-agent';

/** The page of one agent: its team chat, a thread, a private chat with it, or its settings. */
export function TeamAgent() {
  const { slug, teamId, agentId, chatId, threadId } = useParams();
  const inSettings =
    useMatch('/w/:slug/team/:teamId/agents/:agentId/settings') !== null;
  const { data: workspace } = useWorkspace(slug);
  const agents = useAgents(slug);
  const teams = useTeamsWithAgents(slug, workspace?.teams ?? []);
  const team = teams.find((each) => each.id === teamId);
  const agent = team?.agents?.find((each) => each.id === agentId);

  if (!nonEmpty(slug)) {
    return null;
  }

  if (failed(agents)) {
    return (
      <PageNotice>
        <CouldNotLoad
          what={t('agents.loadErrorSubject')}
          retrying={agents.isFetching}
          onRetry={() => void agents.refetch()}
        />
      </PageNotice>
    );
  }

  if (loading(agents) || !workspace) {
    return <AgentPageSkeleton />;
  }

  if (!team || !agent) {
    return (
      <NotFound
        title={t('agents.agentPage.notFound')}
        to={agentsPath(slug)}
        action={t('agents.agentPage.openAgents')}
      >
        {t('agents.agentPage.notFoundDescription')}
      </NotFound>
    );
  }

  return (
    <AgentPage
      key={agent.id}
      slug={slug}
      team={team}
      agent={agent}
      chatId={chatId}
      threadId={threadId}
      inSettings={inSettings}
    />
  );
}
