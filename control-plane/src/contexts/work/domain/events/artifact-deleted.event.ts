import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';

export class ArtifactDeleted implements DomainEvent {
  readonly kind = 'artifact.deleted';

  constructor(
    readonly artifactId: ArtifactId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    // The one person who can open the artifact. Null when its team can.
    readonly reader: UserId | null,
    readonly files: readonly AttachmentId[],
  ) {}
}
