import type { MemoryReview } from '@maintenance/domain/value-objects/usage-run';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const MEMORY_CHANGE_PULL_REQUEST_STATES = [
  'open',
  'merged',
  'closed',
] as const;

export type MemoryChangePullRequestState =
  (typeof MEMORY_CHANGE_PULL_REQUEST_STATES)[number];

export interface MemoryChangePullRequest {
  readonly url: string;
  readonly state: MemoryChangePullRequestState;
}

const STATE_OF_REVIEW: Readonly<
  Record<MemoryReview['state'], MemoryChangePullRequestState>
> = { pending: 'open', applied: 'merged', rejected: 'closed' };

export const memoryChangePullRequest = (
  review: MemoryReview | null,
): MemoryChangePullRequest | null =>
  review !== null && nonEmpty(review.pullRequest)
    ? { url: review.pullRequest, state: STATE_OF_REVIEW[review.state] }
    : null;
