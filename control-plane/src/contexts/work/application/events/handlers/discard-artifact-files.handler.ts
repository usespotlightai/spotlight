import type { ArtifactFilesPort } from '@work/application/ports/artifact-files.port';
import type { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';

export class DiscardArtifactFiles {
  constructor(private readonly files: ArtifactFilesPort) {}

  async on(event: ArtifactDeleted): Promise<void> {
    await this.files.discard(event.workspaceId, event.files);
  }
}
