import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const REVIEW_STATES = [
  'submitted',
  'posted',
  'failed',
  'discarded',
] as const;

export type ReviewState = (typeof REVIEW_STATES)[number];

export const REVIEW_LIFECYCLE = lifecycle(
  {
    name: 'review',
    states: REVIEW_STATES,
    initial: ['submitted'],
    transitions: {
      post: { from: ['submitted'], to: 'posted' },
      fail: { from: ['submitted'], to: 'failed' },
      discard: { from: ['submitted'], to: 'discarded' },
    },
  },
  ({ event, from }) => new InvalidReviewError(`cannot ${event} while ${from}`),
);
