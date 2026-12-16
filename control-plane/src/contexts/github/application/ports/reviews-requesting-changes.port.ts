import type { PastReviewRef } from '@github/application/ports/past-reviews.port';

export const REVIEWS_REQUESTING_CHANGES = Symbol('REVIEWS_REQUESTING_CHANGES');

export interface ReviewsRequestingChangesPort {
  // People's reviews asking for changes that pull requests' records keep, submitted after one time, if any, and before another.
  between(after: Date | null, before: Date): Promise<readonly PastReviewRef[]>;
}
