import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { ArtifactAccess } from '@work/domain/services/artifact-access';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';

export const audienceOf = (found: ArtifactRecord): ArtifactAudience =>
  found.readerId === null
    ? ArtifactAudience.team()
    : ArtifactAudience.only(UserId.of(found.readerId));

// The artifacts a person can open.
export class ArtifactViewing {
  constructor(
    private readonly artifacts: ArtifactReaderPort,
    private readonly access: WorkAccess,
  ) {}

  async openedBy(
    viewer: UserId,
    artifactId: string,
    teamId?: string,
  ): Promise<ArtifactRecord | null> {
    const found = await this.artifacts.find(ArtifactId.of(artifactId));

    if (!found || (teamId !== undefined && found.teamId !== teamId)) {
      return null;
    }

    return (
      (await this.among([found], TeamId.of(found.teamId), viewer))[0] ?? null
    );
  }

  async among(
    found: readonly ArtifactRecord[],
    teamId: TeamId,
    viewer: UserId,
  ): Promise<ArtifactRecord[]> {
    const standing = await this.access.standingOn(teamId, viewer);

    return found.filter((each) =>
      ArtifactAccess.opensTo(audienceOf(each), viewer, standing),
    );
  }
}
