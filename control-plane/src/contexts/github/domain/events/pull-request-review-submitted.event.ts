import type { ReviewState } from '@github/domain/value-objects/review-state.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface SubmittedReview {
  readonly id: number;
  readonly state: ReviewState;
  readonly body: string;
  readonly login: string | null;
  readonly byBot: boolean;
  readonly outside: boolean;
  readonly submittedAt: Date | null;
  readonly commitId: string | null;
}

export class PullRequestReviewSubmitted implements DomainEvent {
  readonly kind = 'pull-request.review-submitted';

  constructor(
    readonly workspaceId: WorkspaceId,
    readonly pullRequest: PullRequestUrl,
    readonly review: SubmittedReview,
  ) {}
}

export type ReviewSaid = Pick<SubmittedReview, 'body' | 'outside' | 'commitId'>;
