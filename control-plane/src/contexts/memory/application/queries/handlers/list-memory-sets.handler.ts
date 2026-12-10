import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { MemorySetResourceDto } from '@memory/application/dto/memory-set-resource.dto';
import type { ListMemorySetsQuery } from '@memory/application/queries/list-memory-sets.query';
import type { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ListMemorySetsHandler implements QueryHandlerPort<
  ListMemorySetsQuery,
  readonly MemorySetResourceDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly sets: MemorySetRepository,
    private readonly resources: MemorySetResources,
  ) {}

  async execute(
    query: ListMemorySetsQuery,
  ): Promise<readonly MemorySetResourceDto[] | null> {
    try {
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );

      if (!workspace) {
        return null;
      }

      const teams = await this.teams.inWorkspace(workspace.workspaceId);
      const perTeam = await Promise.all(
        teams.map(async (team) =>
          this.resources.views(await this.sets.ofTeam(team.id), team.key),
        ),
      );

      return perTeam.flat();
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
