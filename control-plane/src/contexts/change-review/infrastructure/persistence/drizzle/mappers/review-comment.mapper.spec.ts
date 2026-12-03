import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { reviewCommentStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/review-comment.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const REVIEW = ReviewId.of('review_1');
const URL = 'https://github.com/acme/web/pull/1#discussion_r7';

type Row = Parameters<typeof reviewCommentStageOf>[0];

const row = (overrides: Partial<Row>): Row => ({
  state: 'draft',
  githubId: null,
  githubUrl: null,
  editPending: false,
  reviewId: null,
  failureCode: null,
  failureDetail: null,
  sentBody: null,
  ...overrides,
});

const onGitHub = { githubId: 7, githubUrl: URL };

const refused = (problem: string): InconsistentStateError =>
  new InconsistentStateError('review comment', problem);

describe('reviewCommentStageOf', () => {
  it('takes back a posted comment with its review and its copy on GitHub', () => {
    expect(
      reviewCommentStageOf(
        row({ state: 'posted', reviewId: 'review_1', ...onGitHub }),
      ),
    ).toEqual({
      kind: 'posted',
      reviewId: REVIEW,
      github: { at: { id: 7, url: URL }, editPending: false },
    });
  });

  it('takes back a comment deleted on its way to GitHub with the body it sent', () => {
    expect(
      reviewCommentStageOf(
        row({ state: 'deleted', reviewId: 'review_1', sentBody: 'Rename it' }),
      ),
    ).toEqual({
      kind: 'deleted',
      reviewId: REVIEW,
      sentBody: 'Rename it',
      github: null,
    });
  });

  it('takes back a failed comment with its reason', () => {
    expect(
      reviewCommentStageOf(
        row({ state: 'failed', failureCode: 'task-deleted' }),
      ),
    ).toEqual({
      kind: 'failed',
      failure: DeliveryFailure.of('task-deleted', null),
    });
  });

  it('is refused when it is on its way to GitHub without the body it sends', () => {
    expect(() => reviewCommentStageOf(row({ state: 'sending' }))).toThrow(
      refused(
        'is on its way to GitHub without the body it sends, or sends one while not on its way',
      ),
    );
  });

  it('is refused when it sends a body while not on its way to GitHub', () => {
    const problem = refused(
      'is on its way to GitHub without the body it sends, or sends one while not on its way',
    );

    expect(() => reviewCommentStageOf(row({ sentBody: 'Rename it' }))).toThrow(
      problem,
    );
    expect(() =>
      reviewCommentStageOf(
        row({
          state: 'posted',
          reviewId: 'review_1',
          sentBody: 'Rename it',
          ...onGitHub,
        }),
      ),
    ).toThrow(problem);
    expect(() =>
      reviewCommentStageOf(
        row({
          state: 'failed',
          failureCode: 'task-deleted',
          sentBody: 'Rename it',
        }),
      ),
    ).toThrow(problem);
  });

  it('is refused when it is on its way to GitHub with a copy on GitHub', () => {
    expect(() =>
      reviewCommentStageOf(
        row({ state: 'sending', sentBody: 'Rename it', ...onGitHub }),
      ),
    ).toThrow(refused('is on its way to GitHub, yet already on GitHub'));
  });

  it('is refused when it failed with a copy on GitHub or in a review', () => {
    const problem = refused(
      'failed to reach GitHub, yet is on GitHub or in a review',
    );

    expect(() =>
      reviewCommentStageOf(
        row({ state: 'failed', failureCode: 'task-deleted', ...onGitHub }),
      ),
    ).toThrow(problem);
    expect(() =>
      reviewCommentStageOf(
        row({
          state: 'failed',
          failureCode: 'task-deleted',
          reviewId: 'review_1',
        }),
      ),
    ).toThrow(problem);
  });

  it('is refused when it failed without a reason, or has a reason while it did not fail', () => {
    const problem = refused(
      'failed to reach GitHub without a reason, or has a reason while it did not fail',
    );

    expect(() => reviewCommentStageOf(row({ state: 'failed' }))).toThrow(
      problem,
    );
    expect(() =>
      reviewCommentStageOf(
        row({ state: 'posted', failureCode: 'task-deleted', ...onGitHub }),
      ),
    ).toThrow(problem);
  });

  it('is refused when it was deleted on its way to GitHub with a copy on GitHub', () => {
    expect(() =>
      reviewCommentStageOf(
        row({ state: 'deleted', sentBody: 'Rename it', ...onGitHub }),
      ),
    ).toThrow(
      refused('was deleted on its way to GitHub, yet is already on GitHub'),
    );
  });

  it('is refused when a draft is already on GitHub or in a review', () => {
    expect(() => reviewCommentStageOf(row(onGitHub))).toThrow(
      refused('is a draft that is already on GitHub'),
    );
    expect(() => reviewCommentStageOf(row({ reviewId: 'review_1' }))).toThrow(
      refused('is a draft that a review already contains'),
    );
  });

  it('is refused when it is on GitHub without both its number and its link', () => {
    const problem = new InconsistentStateError(
      'review comment',
      'is on GitHub without both its number and its link',
    );

    expect(() =>
      reviewCommentStageOf(
        row({ state: 'posted', githubId: 7, githubUrl: null }),
      ),
    ).toThrow(problem);
    expect(() =>
      reviewCommentStageOf(
        row({ state: 'posted', githubId: 7, githubUrl: '' }),
      ),
    ).toThrow(problem);
    expect(() =>
      reviewCommentStageOf(row({ state: 'posted', githubUrl: URL })),
    ).toThrow(problem);
  });

  it('is refused when it has an edit to send but is not on GitHub', () => {
    expect(() =>
      reviewCommentStageOf(row({ state: 'posted', editPending: true })),
    ).toThrow(refused('has an edit to send to GitHub but is not on GitHub'));
  });
});
