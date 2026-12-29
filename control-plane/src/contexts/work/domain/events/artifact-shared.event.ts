import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';

export class ArtifactShared implements DomainEvent {
  readonly kind = 'artifact.shared';

  constructor(
    readonly artifactId: ArtifactId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly sharedBy: UserId,
  ) {}
}
