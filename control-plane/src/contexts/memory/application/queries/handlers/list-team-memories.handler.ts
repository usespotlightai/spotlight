import type { TeamMemoryDto } from '@memory/application/dto/team-memory.dto';
import type {
  MemoryCriteria,
  MemoryListingPort,
} from '@memory/application/ports/memory-listing.port';
import type {
  ListTeamMemoriesQuery,
  MemoryListing,
} from '@memory/application/queries/list-team-memories.query';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import type { TeamMemoryViews } from '@memory/application/services/team-memory-views.service';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import type { MemoryRepository } from '@memory/domain/repositories/memory.repository';
import { parseMemoryKind } from '@memory/domain/value-objects/memory-kind';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { parseMemoryStatus } from '@memory/domain/value-objects/memory-status';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const pathOf = (raw: string | null): string | null => {
  try {
    return raw === null || raw.trim() === '' ? null : MemoryPath.of(raw).value;
  } catch (error) {
    if (error instanceof InvalidMemoryError) {
      return null;
    }
    throw error;
  }
};

const textOf = (raw: string | null | undefined): string | null => {
  const trimmed = raw?.trim();

  return !nonEmpty(trimmed) ? null : trimmed;
};

const criteriaOf = (listing: MemoryListing): MemoryCriteria => {
  const kind = textOf(listing.kind);
  const lineId = textOf(listing.lineId);
  const stationId = textOf(listing.stationId);
  const repository = textOf(listing.repository);
  const search = textOf(listing.search);

  return {
    status: parseMemoryStatus(listing.status ?? 'active'),
    kind: nonEmpty(kind) ? parseMemoryKind(kind) : null,
    lineId: nonEmpty(lineId) ? LineId.of(lineId) : null,
    stationId: nonEmpty(stationId) ? StationId.of(stationId) : null,
    repository: nonEmpty(repository) ? Repository.of(repository) : null,
    path: pathOf(listing.path),
    search: nonEmpty(search) ? SearchWords.of(search) : null,
    limit: listing.limit,
  };
};

export class ListTeamMemoriesHandler implements QueryHandlerPort<
  ListTeamMemoriesQuery,
  TeamMemoryDto[]
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly listing: MemoryListingPort,
    private readonly memories: MemoryRepository,
    private readonly views: TeamMemoryViews,
  ) {}

  async execute(query: ListTeamMemoriesQuery): Promise<TeamMemoryDto[]> {
    try {
      const access = await this.access.forTeam(
        TeamId.of(query.teamId),
        UserId.of(query.viewerId),
      );

      return await this.views.summaries(
        await this.memories.findAll(
          await this.listing.listed(access.teamId, criteriaOf(query.listing)),
        ),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
