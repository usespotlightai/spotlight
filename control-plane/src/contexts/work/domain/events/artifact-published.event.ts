import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ArtifactVersionNumber } from '@work/domain/value-objects/artifact-version-number.vo';

export class ArtifactPublished implements DomainEvent {
  readonly kind = 'artifact.published';

  constructor(
    readonly artifactId: ArtifactId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    // The one person who can open the artifact. Null when its team can.
    readonly reader: UserId | null,
    readonly number: ArtifactVersionNumber,
  ) {}
}
