import { type Location, Navigate, useLocation, useParams } from 'react-router';

import { AgentPageSkeleton } from '@/components/features/agents/AgentPageSkeleton';
import { TeamWithoutAgent } from '@/components/features/agents/TeamWithoutAgent';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { useAgents } from '@/hooks/api/useAgents';
import { handsSomethingOver } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { agentChatPath, agentPath, NEW_CHAT } from '@/lib/team-agent';

/** Leads to the first agent of a team. A team that has none creates one here. */
export function Agent() {
  const { slug, teamId } = useParams();
  const location: Location<unknown> = useLocation();
  const { state } = location;
  const agents = useAgents(slug);
  const first = agents.data?.find((each) => each.teamId === teamId);

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  if (loading(agents)) {
    return <AgentPageSkeleton />;
  }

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

  const asking = handsSomethingOver(state);

  if (first) {
    return (
      <Navigate
        replace
        to={
          asking
            ? agentChatPath(slug, teamId, first.id, NEW_CHAT)
            : agentPath(slug, teamId, first.id)
        }
        state={state}
      />
    );
  }

  return (
    <TeamWithoutAgent
      key={location.key}
      slug={slug}
      teamId={teamId}
      asking={asking}
    />
  );
}
