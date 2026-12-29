import {
  keepPreviousData,
  useQuery,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useAgentPresence } from '@/hooks/api/useAgentPresence';
import { agentKeys } from '@/lib/agent-keys';
import { teamAgentOf } from '@/lib/agent-response';
import { listTeamAgents, type TeamAgentResponseDto } from '@/lib/api';
import { useLivePoll } from '@/lib/live';
import { nonEmpty } from '@/lib/non-empty';
import { required } from '@/lib/required';
import type { Team } from '@/lib/team';
import type { TeamAgent } from '@/lib/team-agent';

const POLL_MS = 15_000;

/** Every named agent of the workspace, oldest first. */
export function useAgents(
  slug: string | undefined,
): UseQueryResult<TeamAgentResponseDto[]> {
  const pollMs = useLivePoll(POLL_MS);

  return useQuery({
    queryKey: agentKeys.inWorkspace(slug),
    enabled: nonEmpty(slug),
    refetchInterval: pollMs,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data } = await listTeamAgents({
        path: { slug: required(slug) },
        signal,
        throwOnError: true,
      });
      return data;
    },
  });
}

/** The teams, each with its agents once they are known. */
export function useTeamsWithAgents<Each extends Team>(
  slug: string | undefined,
  teams: readonly Each[],
): readonly (Each & Pick<Team, 'agents'>)[] {
  const { data: agents } = useAgents(slug);
  const { data: presences } = useAgentPresence(slug);

  return teams.map((team) => ({
    ...team,
    agents:
      team.agents ??
      agents
        ?.filter((agent) => agent.teamId === team.id)
        .map((agent) =>
          teamAgentOf(
            agent,
            presences?.find((each) => each.agentId === agent.id),
          ),
        ),
  }));
}

/** The agents of one team. Empty until they are known. */
export function useAgentsOfTeam(
  slug: string | undefined,
  teamId: string | undefined,
): readonly TeamAgent[] {
  const { data: agents = [] } = useAgents(slug);

  return agents
    .filter((agent) => agent.teamId === teamId)
    .map((agent) => teamAgentOf(agent));
}
