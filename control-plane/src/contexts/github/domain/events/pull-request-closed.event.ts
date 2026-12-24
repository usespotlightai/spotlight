import type { PullRequestMerge } from '@github/domain/value-objects/pull-request-merge.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PullRequestClosed implements DomainEvent {
  readonly kind = 'pull-request.closed';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly repository: Repository,
    readonly gitHubId: number | null,
    readonly merge: PullRequestMerge | null,
    readonly closedAt: Date | null,
    // Later than every close, merge and reopen before it.
    readonly stateAt: Date,
    // GitHub never reported the close: Spotlight found it by asking GitHub, or in the snapshot of another delivery, so nothing else read it as a happening.
    readonly reconciled = false,
  ) {}
}
