import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ArtifactDto } from '@work/application/dto/artifact.dto';
import type { ReadArtifactQuery } from '@work/application/queries/artifact.queries';
import { artifactDtoOf } from '@work/application/services/artifact-dto';
import type { ArtifactViewing } from '@work/application/services/artifact-viewing.service';

export class ReadArtifactHandler implements QueryHandlerPort<
  ReadArtifactQuery,
  ArtifactDto | null
> {
  constructor(private readonly viewing: ArtifactViewing) {}

  async execute(query: ReadArtifactQuery): Promise<ArtifactDto | null> {
    try {
      const found = await this.viewing.openedBy(
        UserId.of(query.viewerId),
        query.artifactId,
        query.teamId,
      );

      return found && artifactDtoOf(found);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
