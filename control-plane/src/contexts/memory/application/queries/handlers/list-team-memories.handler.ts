import type { MemoryDto } from '@memory/application/dto/memory.dto';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { ListTeamMemoriesQuery } from '@memory/application/queries/list-team-memories.query';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import type { MemoryViews } from '@memory/application/services/memory-views.service';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const asOfOf = (raw: string | null): Date | null => {
  if (!nonEmpty(raw)) {
    return null;
  }

  const at = new Date(raw);

  if (Number.isNaN(at.getTime())) {
    throw new InvalidMemoryError(
      `is listed as of a time, and ${raw} is not one`,
    );
  }

  return at;
};

export class ListTeamMemoriesHandler implements QueryHandlerPort<
  ListTeamMemoriesQuery,
  MemoryDto[]
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly standing: StandingMemoriesPort,
    private readonly views: MemoryViews,
  ) {}

  async execute(query: ListTeamMemoriesQuery): Promise<MemoryDto[]> {
    try {
      const access = await this.access.forTeam(
        TeamId.of(query.teamId),
        UserId.of(query.viewerId),
      );
      const { line, station, repository, search } = query.listing;
      const words = (search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const listed = (
        await this.standing.ofTeam(access.teamId, asOfOf(query.listing.asOf))
      ).filter(
        (each) =>
          access.includes(each) &&
          (line === null || each.key.line === line) &&
          (station === null || each.key.station === station) &&
          (repository === null ||
            each.scope.repository?.value === repository) &&
          words.every((word) => each.content.toLowerCase().includes(word)),
      );

      return await this.views.of(listed);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
