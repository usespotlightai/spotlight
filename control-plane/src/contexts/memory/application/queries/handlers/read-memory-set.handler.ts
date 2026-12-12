import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { MemorySetResourceDto } from '@memory/application/dto/memory-set-resource.dto';
import type { ReadMemorySetQuery } from '@memory/application/queries/read-memory-set.query';
import type { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';

export class ReadMemorySetHandler implements QueryHandlerPort<
  ReadMemorySetQuery,
  MemorySetResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly sets: MemorySetRepository,
    private readonly resources: MemorySetResources,
  ) {}

  async execute(
    query: ReadMemorySetQuery,
  ): Promise<MemorySetResourceDto | null> {
    try {
      const set = await this.sets.withId(MemorySetId.of(query.setId));
      const team = set ? await this.teams.find(set.teamId) : null;

      if (
        !set ||
        !team ||
        !(await this.access.permissionsInWorkspaceOfTeam(
          set.teamId,
          query.principal,
        ))
      ) {
        return null;
      }

      return await this.resources.view(set, team.key);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
