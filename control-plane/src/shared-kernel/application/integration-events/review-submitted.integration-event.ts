export const REVIEW_SUBMITTED = 'github.review-submitted.v1';

export type ReviewSubmittedIntegrationEvent = {
  readonly kind: typeof REVIEW_SUBMITTED;
  readonly workspaceId: string;
  readonly pullRequest: string;
  readonly reviewId: number;
  readonly state: 'approved' | 'changes-requested' | 'commented';
  readonly body: string;
  readonly login: string | null;
  readonly byBot: boolean;
  readonly outside: boolean;
  readonly submittedAt: string | null;
  readonly commitId: string | null;
};
