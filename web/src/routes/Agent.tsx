import { type Location, Navigate, useLocation, useParams } from 'react-router';

import { AgentChats } from '@/components/features/agent/AgentChats';
import { AgentPageSkeleton } from '@/components/features/agents/AgentPageSkeleton';
import { TeamSectionPage } from '@/components/features/team/TeamSectionPage';
import { FileDropZone } from '@/components/shared/attachment/FileDropZone';
import { useAgents } from '@/hooks/api/useAgents';
import { handsSomethingOver } from '@/lib/chat';
import { nonEmpty } from '@/lib/non-empty';
import { loading } from '@/lib/query';
import { agentChatPath, agentPath, NEW_CHAT } from '@/lib/team-agent';

/** The agent of a team without named ones. A team that has some goes to its first. */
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

  if (first) {
    return (
      <Navigate
        replace
        to={
          handsSomethingOver(state)
            ? agentChatPath(slug, teamId, first.id, NEW_CHAT)
            : agentPath(slug, teamId, first.id)
        }
        state={state}
      />
    );
  }

  return (
    <FileDropZone className="flex min-h-0 flex-1 flex-col rounded-lg">
      <TeamSectionPage section="agent">
        <AgentChats slug={slug} teamId={teamId} />
      </TeamSectionPage>
    </FileDropZone>
  );
}
