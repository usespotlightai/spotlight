import { JudgingFailure } from '@replays/domain/value-objects/judging-failure.vo';
import { judgingProgressOf } from '@replays/infrastructure/persistence/drizzle/mappers/judging-progress.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-01-01T00:00:00Z');

const JOB = PendingJob.fresh();

const FAILURE = JudgingFailure.of('errored', AT);

const none = { job: null, judgedAt: null, failure: null };

describe('judgingProgressOf', () => {
  it('loads a judging that is pending, judged or failed', () => {
    expect(judgingProgressOf('change judging', { ...none, job: JOB })).toEqual({
      kind: 'pending',
      job: JOB,
    });
    expect(
      judgingProgressOf('change judging', { ...none, judgedAt: AT }),
    ).toEqual({ kind: 'judged', judgedAt: AT });
    expect(
      judgingProgressOf('change judging', { ...none, failure: FAILURE }),
    ).toEqual({ kind: 'failed', failure: FAILURE });
  });

  it('refuses a judging that is none or more than one of pending, judged and failed', () => {
    const refusal = new InconsistentStateError(
      'side-by-side judging',
      'is either pending, judged or failed, and only one of these',
    );

    for (const stored of [
      none,
      { ...none, job: JOB, judgedAt: AT },
      { ...none, job: JOB, failure: FAILURE },
      { ...none, judgedAt: AT, failure: FAILURE },
    ]) {
      expect(() => judgingProgressOf('side-by-side judging', stored)).toThrow(
        refusal,
      );
    }
  });
});
