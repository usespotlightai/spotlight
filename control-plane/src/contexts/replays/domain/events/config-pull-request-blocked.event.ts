import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// The picked change cannot be written onto the station's file in the repository as it is now; Spotlight keeps the pick and tries again.
export class ConfigPullRequestBlocked implements DomainEvent {
  readonly kind = 'config-pull-request.blocked';

  constructor(
    readonly pullRequestId: ConfigPullRequestId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly reason: ConfigPullRequestReason,
    readonly at: Date,
  ) {}
}
