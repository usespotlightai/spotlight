import { useParams } from 'react-router';

import { AgentsPage } from '@/components/features/agents/AgentsPage';
import { AgentsPageSkeleton } from '@/components/features/agents/AgentsPageSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { useAgents, useTeamsWithAgents } from '@/hooks/api/useAgents';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';

export function Agents() {
  const { slug } = useParams();
  const agents = useAgents(slug);
  const { data: workspace } = useWorkspace(slug);
  const teams = useTeamsWithAgents(slug, workspace?.teams ?? []);

  if (failed(agents)) {
    return (
      <PageNotice title={t('agents.agentNav.title')}>
        <CouldNotLoad
          what={t('agents.agentsPage.loadErrorSubject')}
          retrying={agents.isFetching}
          onRetry={() => void agents.refetch()}
        />
      </PageNotice>
    );
  }

  if (loading(agents) || !workspace || !nonEmpty(slug)) {
    return <AgentsPageSkeleton />;
  }

  return <AgentsPage slug={slug} teams={teams} />;
}
