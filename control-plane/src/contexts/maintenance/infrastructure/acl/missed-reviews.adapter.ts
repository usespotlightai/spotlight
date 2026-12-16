import type { PastReviewsPort } from '@github/application/ports/past-reviews.port';
import type {
  MissedReviewsPort,
  ReviewOnRecord,
} from '@maintenance/application/ports/missed-reviews.port';
import type { SaidReview } from '@maintenance/application/services/record-corrections.service';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export class MissedReviews implements MissedReviewsPort {
  constructor(private readonly github: PastReviewsPort) {}

  async requestingChangesBefore(
    before: Date,
  ): Promise<readonly ReviewOnRecord[]> {
    return (await this.github.requestingChangesBefore(before)).map((each) => ({
      workspaceId: each.workspaceId,
      pullRequest: each.pullRequest.value,
      reviewId: each.reviewId,
      at: each.at,
    }));
  }

  async read(review: ReviewOnRecord): Promise<SaidReview | null> {
    const read = await this.github.read({
      workspaceId: review.workspaceId,
      pullRequest: PullRequestUrl.of(review.pullRequest),
      reviewId: review.reviewId,
      at: review.at,
    });

    return (
      read && {
        workspaceId: review.workspaceId,
        pullRequest: review.pullRequest,
        reviewId: review.reviewId,
        ...read,
      }
    );
  }
}
