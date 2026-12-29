import type { AgentResourceDto } from '@agents/application/dto/agent-resource.dto';
import type { ImportAgentQuery } from '@agents/application/queries/import-agent.query';
import type { AgentResources } from '@agents/application/services/agent-resources.service';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ImportAgentHandler implements QueryHandlerPort<
  ImportAgentQuery,
  AgentResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly agents: AgentRepository,
    private readonly resources: AgentResources,
  ) {}

  async execute(query: ImportAgentQuery): Promise<AgentResourceDto | null> {
    try {
      const address = TeamAddress.parse(query.address);
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );
      const team = workspace
        ? (await this.teams.inWorkspace(workspace.workspaceId)).find(
            (each) => each.key === address.teamKey,
          )
        : undefined;
      const agent = team
        ? await this.agents.at(team.id, AgentKey.of(address.key))
        : null;

      return agent && team ? await this.resources.view(agent, team) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
