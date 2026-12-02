import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const REVIEW_COMMENT_STATES = [
  'draft',
  'sending',
  'posted',
  'failed',
  'deleted',
] as const;

export type ReviewCommentState = (typeof REVIEW_COMMENT_STATES)[number];

export const REVIEW_COMMENT_LIFECYCLE = lifecycle(
  {
    name: 'review comment',
    states: REVIEW_COMMENT_STATES,
    initial: ['draft', 'sending', 'posted'],
    transitions: {
      submit: { from: ['draft'], to: 'sending' },
      post: { from: ['sending'], to: 'posted' },
      fail: { from: ['sending'], to: 'failed' },
      returnToDraft: { from: ['sending'], to: 'draft' },
      delete: { from: ['draft', 'sending', 'posted', 'failed'], to: 'deleted' },
    },
  },
  ({ event, from }) =>
    new InvalidReviewError(`comment cannot ${event} while ${from}`),
);
