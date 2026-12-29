import type { AgentResourceDto } from '@agents/application/dto/agent-resource.dto';
import type { ListAgentResourcesQuery } from '@agents/application/queries/list-agent-resources.query';
import type { AgentResources } from '@agents/application/services/agent-resources.service';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ListAgentResourcesHandler implements QueryHandlerPort<
  ListAgentResourcesQuery,
  readonly AgentResourceDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly resources: AgentResources,
  ) {}

  async execute(
    query: ListAgentResourcesQuery,
  ): Promise<readonly AgentResourceDto[] | null> {
    try {
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );

      if (!workspace) {
        return null;
      }

      const teams = await this.teams.inWorkspace(workspace.workspaceId);

      return (
        await Promise.all(teams.map((team) => this.resources.ofTeam(team)))
      ).flat();
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
