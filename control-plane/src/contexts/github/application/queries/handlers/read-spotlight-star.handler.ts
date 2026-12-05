import type {
  RepositoryStarsPort,
  StarRead,
} from '@github/application/ports/repository-stars.port';
import type { ReadSpotlightStarQuery } from '@github/application/queries/read-spotlight-star.query';
import { SPOTLIGHT_REPOSITORY } from '@github/application/services/spotlight-repository';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadSpotlightStarHandler implements QueryHandlerPort<
  ReadSpotlightStarQuery,
  StarRead
> {
  constructor(private readonly stars: RepositoryStarsPort) {}

  execute(query: ReadSpotlightStarQuery): Promise<StarRead> {
    return this.stars.readOf(UserId.of(query.viewerId), SPOTLIGHT_REPOSITORY);
  }
}
