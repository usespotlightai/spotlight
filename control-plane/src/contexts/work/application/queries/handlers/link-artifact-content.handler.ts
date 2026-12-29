import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ArtifactContentLinksDto } from '@work/application/dto/artifact.dto';
import type { ArtifactLinksPort } from '@work/application/ports/artifact-links.port';
import type { LinkArtifactContentQuery } from '@work/application/queries/artifact.queries';
import type { ArtifactViewing } from '@work/application/services/artifact-viewing.service';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';

export class LinkArtifactContentHandler implements QueryHandlerPort<
  LinkArtifactContentQuery,
  ArtifactContentLinksDto | null
> {
  constructor(
    private readonly viewing: ArtifactViewing,
    private readonly links: ArtifactLinksPort,
  ) {}

  async execute(
    query: LinkArtifactContentQuery,
  ): Promise<ArtifactContentLinksDto | null> {
    try {
      const found = await this.viewing.openedBy(
        UserId.of(query.viewerId),
        query.artifactId,
        query.teamId,
      );
      const version = found?.versions.find(
        (each) => each.number === query.version,
      );

      if (!found || !version) {
        return null;
      }

      const link = {
        artifactId: found.id,
        version: version.number,
        viewerId: query.viewerId,
      };
      const shown = this.links.sign({ ...link, download: false });

      return {
        format: artifactFormatOf(version.file),
        url: shown.url,
        downloadUrl: this.links.sign({ ...link, download: true }).url,
        expiresAt: shown.expiresAt,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
