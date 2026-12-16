import type { PastReview } from '@github/application/ports/past-reviews.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SUBMITTED_REVIEWS = Symbol('SUBMITTED_REVIEWS');

// A review as GitHub returns it: outside is GitHub's author_association alone.
export type SubmittedReviewDto = PastReview;

export interface SubmittedReviewsPort {
  // Null when GitHub no longer has the review.
  submitted(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    reviewId: number,
  ): Promise<SubmittedReviewDto | null>;
}
