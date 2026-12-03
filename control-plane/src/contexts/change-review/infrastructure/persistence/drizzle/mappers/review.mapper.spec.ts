import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { reviewStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/review.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const POSTED_AT = new Date('2026-11-16T10:00:00.000Z');

type Row = Parameters<typeof reviewStageOf>[0];

const row = (overrides: Partial<Row>): Row => ({
  state: 'submitted',
  verdict: 'approve',
  githubId: null,
  verdictOnGitHub: null,
  postedAt: null,
  failureCode: null,
  failureDetail: null,
  ...overrides,
});

const posted: Partial<Row> = {
  state: 'posted',
  githubId: 42,
  verdictOnGitHub: 'comment',
  postedAt: POSTED_AT,
};

const refused = (problem: string): InconsistentStateError =>
  new InconsistentStateError('review', problem);

describe('reviewStageOf', () => {
  it('takes back a posted review with its number, verdict and time on GitHub', () => {
    expect(reviewStageOf(row(posted))).toEqual({
      kind: 'posted',
      githubId: 42,
      verdictOnGitHub: 'comment',
      postedAt: POSTED_AT,
    });
  });

  it('takes back a failed review with its reason', () => {
    expect(
      reviewStageOf(row({ state: 'failed', failureCode: 'not-connected' })),
    ).toEqual({
      kind: 'failed',
      failure: DeliveryFailure.of('not-connected', null),
    });
  });

  it('is refused when it is posted without the time it was posted', () => {
    expect(() => reviewStageOf(row({ ...posted, postedAt: null }))).toThrow(
      refused(
        'is posted without the time it was posted, or has one while not posted',
      ),
    );
  });

  it('is refused when it has a posted time while not posted', () => {
    const problem = refused(
      'is posted without the time it was posted, or has one while not posted',
    );

    expect(() => reviewStageOf(row({ postedAt: POSTED_AT }))).toThrow(problem);
    expect(() =>
      reviewStageOf(
        row({
          state: 'failed',
          failureCode: 'not-connected',
          postedAt: POSTED_AT,
        }),
      ),
    ).toThrow(problem);
  });

  it('is refused when it is posted without a number, or numbered while not posted', () => {
    const problem = refused(
      'is posted without a number on GitHub, or numbered without being posted',
    );

    expect(() => reviewStageOf(row({ ...posted, githubId: null }))).toThrow(
      problem,
    );
    expect(() => reviewStageOf(row({ githubId: 42 }))).toThrow(problem);
  });

  it('is refused when it is posted without a verdict, or has one while not posted', () => {
    const problem = refused(
      'is posted without the verdict GitHub took, or GitHub took a verdict it cannot take',
    );

    expect(() =>
      reviewStageOf(row({ ...posted, verdictOnGitHub: null })),
    ).toThrow(problem);
    expect(() => reviewStageOf(row({ verdictOnGitHub: 'comment' }))).toThrow(
      problem,
    );
  });

  it('is refused when GitHub took a verdict the review cannot take', () => {
    expect(() =>
      reviewStageOf(row({ ...posted, verdictOnGitHub: 'request-changes' })),
    ).toThrow(
      refused(
        'is posted without the verdict GitHub took, or GitHub took a verdict it cannot take',
      ),
    );
    expect(
      reviewStageOf(row({ ...posted, verdictOnGitHub: 'approve' })).kind,
    ).toBe('posted');
  });

  it('is refused when it failed without a reason, or has a reason while it did not fail', () => {
    const problem = refused(
      'failed to reach GitHub without a reason, or has a reason while it did not fail',
    );

    expect(() => reviewStageOf(row({ state: 'failed' }))).toThrow(problem);
    expect(() =>
      reviewStageOf(row({ ...posted, failureCode: 'not-connected' })),
    ).toThrow(problem);
    expect(() =>
      reviewStageOf(row({ state: 'discarded', failureCode: 'not-connected' })),
    ).toThrow(problem);
  });
});
