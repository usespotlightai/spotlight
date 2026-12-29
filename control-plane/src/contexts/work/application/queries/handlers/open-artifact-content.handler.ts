import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ArtifactContentDto } from '@work/application/dto/artifact.dto';
import type { ArtifactLinksPort } from '@work/application/ports/artifact-links.port';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { OpenArtifactContentQuery } from '@work/application/queries/artifact.queries';
import type { ArtifactViewing } from '@work/application/services/artifact-viewing.service';
import { artifactFormatOf } from '@work/domain/value-objects/artifact-format';
import { Attachment } from '@work/domain/value-objects/attachment.vo';

export class OpenArtifactContentHandler implements QueryHandlerPort<
  OpenArtifactContentQuery,
  ArtifactContentDto | null
> {
  constructor(
    private readonly links: ArtifactLinksPort,
    private readonly viewing: ArtifactViewing,
    private readonly files: AttachmentStorePort,
  ) {}

  // Asks again whether the person can open it, so a link stops working when they leave the team.
  async execute(
    query: OpenArtifactContentQuery,
  ): Promise<ArtifactContentDto | null> {
    try {
      const link = this.links.open(query.token);
      const found =
        link &&
        (await this.viewing.openedBy(
          UserId.of(link.viewerId),
          link.artifactId,
        ));
      const version = found?.versions.find(
        (each) => each.number === link?.version,
      );

      if (!link || !found || !version) {
        return null;
      }

      const file = Attachment.rehydrate(version.file);
      const { bytes } = await this.files.open(
        WorkspaceId.of(found.workspaceId),
        file,
      );

      return {
        bytes,
        format: artifactFormatOf(file),
        contentType: file.contentType,
        fileName: file.name,
        download: link.download,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
