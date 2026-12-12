import type { TeamMemorySetDto } from '@memory/application/dto/team-memory-set.dto';
import type { ListTeamMemorySetsQuery } from '@memory/application/queries/list-team-memory-sets.query';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import {
  type MemorySetResources,
  warningsOf,
} from '@memory/application/services/memory-set-resources.service';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ListTeamMemorySetsHandler implements QueryHandlerPort<
  ListTeamMemorySetsQuery,
  TeamMemorySetDto[]
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly sets: MemorySetRepository,
    private readonly resources: MemorySetResources,
  ) {}

  async execute(query: ListTeamMemorySetsQuery): Promise<TeamMemorySetDto[]> {
    try {
      const access = await this.access.forTeam(
        TeamId.of(query.teamId),
        UserId.of(query.viewerId),
      );
      const lines = await this.resources.layoutsOf(access.teamId);

      return (await this.sets.ofTeam(access.teamId))
        .filter((each) => each.workspaceId.equals(access.workspaceId))
        .map((set) => ({
          setId: set.id.value,
          line: set.place.line,
          station: set.place.station,
          source: set.source && {
            repository: set.source.repository.value,
            path: set.source.path,
          },
          writable: set.writable,
          warnings: warningsOf(set.place, set.source, set.writable, lines),
        }));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
