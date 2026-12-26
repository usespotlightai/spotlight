import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import type { JudgingProgress } from '@replays/domain/value-objects/judging-status';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';

interface StoredJudgingProgress {
  readonly job: PendingJob | null;
  readonly judgedAt: Date | null;
  readonly failure: JudgingFailure | null;
}

export const judgingFailureOf = (
  judging: string,
  stored: { readonly failure: string | null; readonly failedAt: Date | null },
): JudgingFailure | null => {
  const { failure, failedAt } = stored;

  if ((failure === null) !== (failedAt === null)) {
    throw new InconsistentStateError(
      judging,
      'failed without saying when, or says when without a failure',
    );
  }

  return failure !== null && failedAt !== null
    ? JudgingFailure.of(failure, failedAt)
    : null;
};

export const judgingProgressOf = (
  judging: string,
  stored: StoredJudgingProgress,
): JudgingProgress => {
  const { job, judgedAt, failure } = stored;

  if (job !== null && judgedAt === null && failure === null) {
    return { kind: 'pending', job };
  }
  if (judgedAt !== null && job === null && failure === null) {
    return { kind: 'judged', judgedAt };
  }
  if (failure !== null && job === null && judgedAt === null) {
    return { kind: 'failed', failure };
  }

  throw new InconsistentStateError(
    judging,
    'is either pending, judged or failed, and only one of these',
  );
};
