import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const standingOf = (
  agent: Agent,
  atCeiling: readonly AgentId[],
): TeamAgent['standing'] => {
  if (agent.paused) {
    return 'paused';
  }

  return atCeiling.some((each) => each.equals(agent.id))
    ? 'at-ceiling'
    : 'active';
};

const teamAgentOf = (
  agent: Agent,
  teamLines: readonly LineView[],
  atCeiling: readonly AgentId[],
): TeamAgent => ({
  id: agent.id,
  workspaceId: agent.workspaceId,
  teamId: agent.teamId,
  key: agent.key.value,
  name: agent.name.value,
  role: agent.role.value || null,
  prompt: agent.prompt.value || null,
  harness: agent.harness,
  model: agent.model,
  effort: agent.effort,
  repositories: agent.repositories ?? 'all',
  tools: agent.tools.map((each) => Tool.of(each.value)),
  taskPolicy: {
    lineIds: teamLines
      .filter((line) => agent.tasks.lines.some((key) => key.value === line.key))
      .map((line) => LineId.of(line.id)),
    file: agent.tasks.file,
    maxOpen: agent.tasks.maxOpen,
  },
  paused: agent.paused,
  standing: standingOf(agent, atCeiling),
  managedBy: agent.managedBy,
});

export class AgentDirectory implements AgentsPort {
  constructor(
    private readonly agents: AgentRepository,
    private readonly lines: LinesPort,
    private readonly ceiling: AgentCeiling,
  ) {}

  async find(id: AgentId): Promise<TeamAgent | null> {
    return this.published(await this.agents.withId(id));
  }

  async ofTeam(teamId: TeamId): Promise<readonly TeamAgent[]> {
    const agents = await this.agents.ofTeam(teamId);
    const lines = agents.some((each) => each.tasks.lines.length > 0)
      ? await this.lines.ofTeam(teamId)
      : [];

    const atCeiling = await this.stoppedAmong(agents);

    return agents.map((each) => teamAgentOf(each, lines, atCeiling));
  }

  async byName(
    workspaceId: WorkspaceId,
    name: string,
  ): Promise<TeamAgent | null> {
    const called = AgentName.parsed(name);

    return called
      ? this.published(await this.agents.named(workspaceId, called))
      : null;
  }

  async oldestOfTeam(teamId: TeamId): Promise<TeamAgent | null> {
    return this.published(firstOf(await this.agents.ofTeam(teamId)) ?? null);
  }

  private async published(agent: Agent | null): Promise<TeamAgent | null> {
    return (
      agent &&
      teamAgentOf(
        agent,
        agent.tasks.lines.length > 0
          ? await this.lines.ofTeam(agent.teamId)
          : [],
        await this.stoppedAmong([agent]),
      )
    );
  }

  private stoppedAmong(agents: readonly Agent[]): Promise<readonly AgentId[]> {
    return this.ceiling.stoppedAmong(agents.map((each) => each.id));
  }
}
