import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { LineAgents } from '@work/application/services/line-agents.service';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';

export const lineAgentsOf = (
  agents: Pick<AgentsPort, 'ofTeam'>,
  // The people of the workspace by email, and those of them on the team.
  people: Readonly<Record<string, UserId>> = {},
  team: readonly UserId[] = Object.values(people),
): LineAgents =>
  new LineAgents(
    agents,
    { byEmail: async (_, email) => people[email] ?? null },
    { membersOf: async () => TeamMembers.of(team) },
  );

export const NO_LINE_AGENTS = lineAgentsOf({ ofTeam: async () => [] });
