import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { MemorySetResourceDto } from '@memory/application/dto/memory-set-resource.dto';
import type { ImportMemorySetQuery } from '@memory/application/queries/import-memory-set.query';
import type { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemorySetPlace } from '@memory/domain/value-objects/memory-set-place.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const placeOf = (address: string) => {
  const [team, line = null, station = null, ...rest] = address.split('/');

  if (!team || rest.length > 0) {
    throw new InvalidMemorySetError(
      ['address'],
      'is a team key, then a line and a station when it has them, as in core/delivery/implementation',
    );
  }

  return { team, keys: MemorySetPlace.keys({ line, station }) };
};

export class ImportMemorySetHandler implements QueryHandlerPort<
  ImportMemorySetQuery,
  MemorySetResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly sets: MemorySetRepository,
    private readonly resources: MemorySetResources,
  ) {}

  async execute(
    query: ImportMemorySetQuery,
  ): Promise<MemorySetResourceDto | null> {
    try {
      const { team: teamKey, keys } = placeOf(query.address);
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );
      const team = workspace
        ? (await this.teams.inWorkspace(workspace.workspaceId)).find(
            (each) => each.key === teamKey,
          )
        : undefined;

      if (!team) {
        return null;
      }

      const set = await this.sets.at(team.id, keys);

      return set ? await this.resources.view(set, team.key) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
