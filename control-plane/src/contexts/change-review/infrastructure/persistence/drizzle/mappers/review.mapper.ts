import {
  Review,
  type ReviewStage,
} from '@change-review/domain/aggregates/review.aggregate';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import type { review } from '@change-review/infrastructure/persistence/drizzle/schemas/review.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

type Row = typeof review.$inferSelect;

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('review', problem);

export const reviewStageOf = (
  row: Pick<
    Row,
    | 'state'
    | 'verdict'
    | 'githubId'
    | 'verdictOnGitHub'
    | 'postedAt'
    | 'failureCode'
    | 'failureDetail'
  >,
): ReviewStage => {
  const failure = row.failureCode
    ? DeliveryFailure.rehydrate(row.failureCode, row.failureDetail)
    : null;
  const numbered = (): InconsistentStateError =>
    inconsistent(
      'is posted without a number on GitHub, or numbered without being posted',
    );
  const verdict = (): InconsistentStateError =>
    inconsistent(
      'is posted without the verdict GitHub took, or GitHub took a verdict it cannot take',
    );
  const wrongFailure = (): InconsistentStateError =>
    inconsistent(
      'failed to reach GitHub without a reason, or has a reason while it did not fail',
    );
  const postedAt = (): InconsistentStateError =>
    inconsistent(
      'is posted without the time it was posted, or has one while not posted',
    );

  if (row.state === 'posted') {
    if (row.githubId === null) {
      throw numbered();
    }
    if (
      row.verdictOnGitHub === null ||
      !Review.takesOnGitHub(row.verdict, row.verdictOnGitHub)
    ) {
      throw verdict();
    }
    if (failure !== null) {
      throw wrongFailure();
    }
    if (row.postedAt === null) {
      throw postedAt();
    }

    return {
      kind: row.state,
      githubId: row.githubId,
      verdictOnGitHub: row.verdictOnGitHub,
      postedAt: row.postedAt,
    };
  }
  if (row.githubId !== null) {
    throw numbered();
  }
  if (row.verdictOnGitHub !== null) {
    throw verdict();
  }
  if (row.state === 'failed') {
    if (failure === null) {
      throw wrongFailure();
    }
    if (row.postedAt !== null) {
      throw postedAt();
    }

    return { kind: row.state, failure };
  }
  if (failure !== null) {
    throw wrongFailure();
  }
  if (row.postedAt !== null) {
    throw postedAt();
  }

  return { kind: row.state };
};
