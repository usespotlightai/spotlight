import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A review as GitHub said it, by its webhook or when read again.
export interface SaidReview {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly reviewId: number;
  readonly state: 'approved' | 'changes-requested' | 'commented';
  readonly body: string;
  readonly byBot: boolean;
  readonly outside: boolean;
  readonly commitId: string | null;
  readonly submittedAt: Date | null;
}

export const MISSED_REVIEWS = Symbol('MAINTENANCE_MISSED_REVIEWS');

// A person's review asking for changes, as the pull request's record keeps it.
export interface ReviewOnRecord {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: string;
  readonly reviewId: number;
  readonly at: Date;
}

// Reviews submitted after one time, if any, and before another, read again from GitHub as the webhook gave them.
export interface MissedReviewsPort {
  requestingChangesBetween(
    after: Date | null,
    before: Date,
  ): Promise<readonly ReviewOnRecord[]>;
  // Null when GitHub no longer has it as submitted, as when it was dismissed.
  read(review: ReviewOnRecord): Promise<SaidReview | null>;
}
