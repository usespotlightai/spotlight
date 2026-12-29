import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkAccess } from '@work/application/services/work-access.service';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import { UnknownArtifactError } from '@work/domain/exceptions/unknown-artifact.error';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';

export class ArtifactLoader {
  constructor(
    private readonly artifacts: ArtifactRepository,
    private readonly access: WorkAccess,
  ) {}

  async openedBy(
    teamId: string,
    artifactId: string,
    person: string,
  ): Promise<Artifact> {
    const found = await this.artifacts.find(ArtifactId.of(artifactId));
    const viewer = UserId.of(person);

    if (
      found?.teamId.value !== teamId ||
      !ArtifactAccess.opensTo(
        found.audience,
        viewer,
        await this.access.standingOn(found.teamId, viewer),
      )
    ) {
      throw new UnknownArtifactError(artifactId);
    }

    return found;
  }
}
