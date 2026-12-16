import type {
  PastReview,
  PastReviewRef,
  PastReviewsPort,
} from '@github/application/ports/past-reviews.port';
import type { ReviewsRequestingChangesPort } from '@github/application/ports/reviews-requesting-changes.port';
import type { SubmittedReviewsPort } from '@github/application/ports/submitted-reviews.port';
import type { AuthorBelonging } from '@github/application/services/author-belonging.service';

export class PastReviews implements PastReviewsPort {
  constructor(
    private readonly kept: ReviewsRequestingChangesPort,
    private readonly github: SubmittedReviewsPort,
    private readonly belonging: AuthorBelonging,
  ) {}

  requestingChangesBetween(
    after: Date | null,
    before: Date,
  ): Promise<readonly PastReviewRef[]> {
    return this.kept.between(after, before);
  }

  async read(ref: PastReviewRef): Promise<PastReview | null> {
    const review = await this.github.submitted(
      ref.workspaceId,
      ref.pullRequest,
      ref.reviewId,
    );

    if (!review) {
      return null;
    }

    // As the webhook does: an author GitHub calls outside is checked only for a review that says something.
    return review.body.trim() === ''
      ? review
      : {
          ...review,
          outside: await this.belonging.outside(ref.workspaceId, {
            pullRequest: ref.pullRequest.value,
            login: review.login,
            byBot: review.byBot,
            outside: review.outside,
          }),
        };
  }
}
