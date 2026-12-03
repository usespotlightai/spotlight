import { REVIEW_COMMENT_LIFECYCLE } from '@change-review/domain/lifecycles/review-comment.lifecycle';
import { describe, expect, it } from 'vitest';

describe('REVIEW_COMMENT_LIFECYCLE', () => {
  it('ends only when the comment is deleted', () => {
    expect(REVIEW_COMMENT_LIFECYCLE.terminal).toEqual(['deleted']);
  });

  it('settles a comment on its way to GitHub as posted, failed or back in draft', () => {
    expect(REVIEW_COMMENT_LIFECYCLE.eventsFrom('sending')).toEqual([
      'post',
      'fail',
      'returnToDraft',
      'delete',
    ]);
  });
});
