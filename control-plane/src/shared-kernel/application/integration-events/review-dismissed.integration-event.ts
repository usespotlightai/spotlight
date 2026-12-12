export const REVIEW_DISMISSED = 'github.review-dismissed.v1';

export type ReviewDismissedIntegrationEvent = {
  readonly kind: typeof REVIEW_DISMISSED;
  readonly workspaceId: string;
  readonly pullRequest: string;
  readonly reviewId: number;
};
