import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import type { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');

export interface AgentRepository {
  withId(id: AgentId): Promise<Agent | null>;

  // Until the transaction ends, nobody changes or deletes it. What is stored about it meanwhile goes with it later.
  locked(id: AgentId): Promise<Agent | null>;

  at(teamId: TeamId, key: AgentKey): Promise<Agent | null>;

  named(workspaceId: WorkspaceId, name: AgentName): Promise<Agent | null>;

  // Oldest first.
  ofTeam(teamId: TeamId): Promise<readonly Agent[]>;

  // Oldest first.
  ofWorkspace(workspaceId: WorkspaceId): Promise<readonly Agent[]>;

  // Until the transaction ends, no other agent joins the team. Taken after the station reference lock where both are.
  rosterOf(teamId: TeamId): Promise<AgentRoster>;

  save(agent: Agent): Promise<void>;
}
