import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const REVIEW_DISMISSALS = Symbol('REVIEW_DISMISSALS');

// Whether a person dismissed a review on a pull request Spotlight knows, whichever arrived first.
export interface ReviewDismissalsPort {
  dismissed(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    reviewId: number,
  ): Promise<boolean>;
}
