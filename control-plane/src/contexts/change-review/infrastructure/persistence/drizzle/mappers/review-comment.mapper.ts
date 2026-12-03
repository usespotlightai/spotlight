import type { ReviewCommentStage } from '@change-review/domain/aggregates/review-comment.aggregate';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import type { reviewComment } from '@change-review/infrastructure/persistence/drizzle/schemas/review.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type Row = typeof reviewComment.$inferSelect;

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('review comment', problem);

export const reviewCommentStageOf = (
  row: Pick<
    Row,
    | 'state'
    | 'githubId'
    | 'githubUrl'
    | 'editPending'
    | 'reviewId'
    | 'failureCode'
    | 'failureDetail'
    | 'sentBody'
  >,
): ReviewCommentStage => {
  const linked = row.githubUrl !== null && row.githubUrl !== '';

  if ((row.githubId !== null) !== linked) {
    throw inconsistent('is on GitHub without both its number and its link');
  }

  const github =
    row.githubId !== null && row.githubUrl !== null && linked
      ? {
          at: { id: row.githubId, url: row.githubUrl },
          editPending: row.editPending,
        }
      : null;
  const reviewId = nonEmpty(row.reviewId) ? ReviewId.of(row.reviewId) : null;
  const failure = row.failureCode
    ? DeliveryFailure.rehydrate(row.failureCode, row.failureDetail)
    : null;
  const { sentBody } = row;
  const sending = (): InconsistentStateError =>
    inconsistent(
      'is on its way to GitHub without the body it sends, or sends one while not on its way',
    );
  const wrongFailure = (): InconsistentStateError =>
    inconsistent(
      'failed to reach GitHub without a reason, or has a reason while it did not fail',
    );

  if (row.state === 'draft' && github) {
    throw inconsistent('is a draft that is already on GitHub');
  }
  if (row.state === 'draft' && reviewId) {
    throw inconsistent('is a draft that a review already contains');
  }
  if (row.state !== 'sending' && row.state !== 'deleted' && sentBody !== null) {
    throw sending();
  }
  if (row.editPending && !github) {
    throw inconsistent('has an edit to send to GitHub but is not on GitHub');
  }
  if (row.state !== 'failed' && failure !== null) {
    throw wrongFailure();
  }

  switch (row.state) {
    case 'draft':
      return { kind: row.state };
    case 'sending':
      if (sentBody === null) {
        throw sending();
      }
      if (github) {
        throw inconsistent('is on its way to GitHub, yet already on GitHub');
      }
      return { kind: row.state, sentBody, reviewId };
    case 'posted':
      return { kind: row.state, reviewId, github };
    case 'failed':
      if (failure === null) {
        throw wrongFailure();
      }
      if (github || reviewId) {
        throw inconsistent(
          'failed to reach GitHub, yet is on GitHub or in a review',
        );
      }
      return { kind: row.state, failure };
    case 'deleted':
      if (sentBody === null) {
        return { kind: row.state, reviewId, sentBody, github };
      }
      if (github) {
        throw inconsistent(
          'was deleted on its way to GitHub, yet is already on GitHub',
        );
      }
      return { kind: row.state, reviewId, sentBody, github };
  }
};
