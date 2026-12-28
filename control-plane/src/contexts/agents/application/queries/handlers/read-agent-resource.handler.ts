import type { AgentResourceDto } from '@agents/application/dto/agent-resource.dto';
import type { ReadAgentResourceQuery } from '@agents/application/queries/read-agent-resource.query';
import type { AgentResources } from '@agents/application/services/agent-resources.service';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';

export class ReadAgentResourceHandler implements QueryHandlerPort<
  ReadAgentResourceQuery,
  AgentResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly agents: AgentRepository,
    private readonly resources: AgentResources,
  ) {}

  async execute(
    query: ReadAgentResourceQuery,
  ): Promise<AgentResourceDto | null> {
    try {
      const agent = await this.agents.withId(AgentId.of(query.agentId));
      const seen = agent
        ? await this.access.permissionsInWorkspaceOfTeam(
            agent.teamId,
            query.principal,
          )
        : null;
      const team = agent && seen ? await this.teams.find(agent.teamId) : null;

      return agent && team ? await this.resources.view(agent, team) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
