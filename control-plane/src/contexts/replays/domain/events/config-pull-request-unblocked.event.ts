import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A pick that waited for its file in the repository no longer does: its pull request opened, or Spotlight gave it up.
export class ConfigPullRequestUnblocked implements DomainEvent {
  readonly kind = 'config-pull-request.unblocked';

  constructor(
    readonly pullRequestId: ConfigPullRequestId,
    readonly workspaceId: WorkspaceId,
    readonly at: Date,
  ) {}
}
