import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** A person dismissed a review Spotlight had recorded on the pull request. */
export class PullRequestReviewDismissed implements DomainEvent {
  readonly kind = 'pull-request.review-dismissed';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly reviewId: number,
  ) {}
}
