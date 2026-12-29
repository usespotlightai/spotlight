import type { AgentResourceDto } from '@agents/application/dto/agent-resource.dto';
import { AgentProblems } from '@agents/application/rendering/agent-problems';
import { recordOf } from '@agents/application/services/agent-records.service';
import type { Agent } from '@agents/domain/aggregates/agent.aggregate';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { TeamProfile } from '@identity/application/ports/team-directory.port';
import type { LinesPort } from '@lines/application/ports/lines.port';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';

const viewOf = (
  agent: Agent,
  team: TeamProfile,
  lines: ReadonlySet<string>,
): AgentResourceDto => ({
  ...recordOf(agent),
  address: TeamAddress.of(team.key, agent.key.value).toString(),
  warnings: agent.tasks.lines
    .filter((each) => !lines.has(each.value))
    .map((each) => AgentProblems.noSuchLine(each.value)),
});

export class AgentResources {
  constructor(
    private readonly agents: AgentRepository,
    private readonly lines: LinesPort,
  ) {}

  async view(agent: Agent, team: TeamProfile): Promise<AgentResourceDto> {
    return viewOf(agent, team, await this.lineKeysOf(team));
  }

  async ofTeam(team: TeamProfile): Promise<readonly AgentResourceDto[]> {
    const agents = await this.agents.ofTeam(team.id);

    if (agents.length === 0) {
      return [];
    }

    const lines = await this.lineKeysOf(team);

    return agents.map((each) => viewOf(each, team, lines));
  }

  private async lineKeysOf(team: TeamProfile): Promise<ReadonlySet<string>> {
    return new Set((await this.lines.ofTeam(team.id)).map((each) => each.key));
  }
}
