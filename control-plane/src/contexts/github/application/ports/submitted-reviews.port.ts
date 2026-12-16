import type { PastReview } from '@github/application/ports/past-reviews.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SUBMITTED_REVIEWS = Symbol('SUBMITTED_REVIEWS');

export interface SubmittedReviewsPort {
  // Null when GitHub no longer has the review; its outside is GitHub's author_association alone.
  submitted(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    reviewId: number,
  ): Promise<PastReview | null>;
}
