import { submittedReviewOf } from '@github/infrastructure/github/github-submitted-reviews';
import { describe, expect, it } from 'vitest';

describe('a review read again from GitHub', () => {
  it('reads as the webhook reads it', () => {
    expect(
      submittedReviewOf({
        state: 'CHANGES_REQUESTED',
        body: 'Add a CHANGELOG.md line under Unreleased for this change.',
        user: { login: 'leon-liang', type: 'User' },
        author_association: 'OWNER',
        submitted_at: '2026-12-10T09:58:07Z',
        commit_id: '7c9f74bc922c6c3c7291940102f00626abacc8dd',
      }),
    ).toEqual({
      state: 'changes-requested',
      body: 'Add a CHANGELOG.md line under Unreleased for this change.',
      login: 'leon-liang',
      byBot: false,
      outside: false,
      submittedAt: new Date('2026-12-10T09:58:07Z'),
      commitId: '7c9f74bc922c6c3c7291940102f00626abacc8dd',
    });
  });

  it('is no submitted review once dismissed', () => {
    expect(submittedReviewOf({ state: 'DISMISSED', body: 'No' })).toBeNull();
  });
});
