import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PAST_REVIEWS = Symbol('PAST_REVIEWS');

// A person's review asking for changes, as the pull request's record keeps it.
export interface PastReviewRef {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly reviewId: number;
  readonly at: Date;
}

// A review as GitHub has it now, with whether its author is outside the repository told as the webhook tells it.
export interface PastReview {
  readonly state: 'approved' | 'changes-requested' | 'commented';
  readonly body: string;
  readonly login: string | null;
  readonly byBot: boolean;
  readonly outside: boolean;
  readonly submittedAt: Date | null;
  readonly commitId: string | null;
}

// Reviews submitted after one time, if any, and before another, read again from GitHub for what their record does not keep.
export interface PastReviewsPort {
  requestingChangesBetween(
    after: Date | null,
    before: Date,
  ): Promise<readonly PastReviewRef[]>;
  read(ref: PastReviewRef): Promise<PastReview | null>;
}
