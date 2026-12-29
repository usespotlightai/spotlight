import { InvalidRunOutcomeError } from '@runs/domain/exceptions/invalid-run-outcome.error';
import {
  RUN_FAILURES,
  RunFailure,
} from '@runs/domain/value-objects/run-failure.vo';
import { describe, expect, it } from 'vitest';

describe('RunFailure', () => {
  it.each([
    ['exited', false, 1],
    ['unprepared', false, 1],
    ['refused', false, 1],
    ['unprovisioned', false, 1],
    ['cancelled', false, 1],
    ['start-gate-unanswered', true, 6],
    ['runner-lost', true, 3],
    ['timed-out', true, 3],
    ['unfetched', true, 4],
    ['usage-limited', true, 6],
    ['credential-rejected', true, 6],
    ['secrets-not-allowed', true, 6],
  ])(
    'states whether a run that %s may be retried (%s, %i attempts in all)',
    (code, allowsRetry, maxAttempts) => {
      const failure = RunFailure.of(code);

      expect(failure.retry.allowsRetry).toBe(allowsRetry);
      expect(failure.retry.maxAttempts).toBe(maxAttempts);
    },
  );

  it('states a retry for every code it knows', () => {
    expect(Object.keys(RUN_FAILURES).sort()).toEqual(
      [
        'cancelled',
        'credential-rejected',
        'exited',
        'start-gate-unanswered',
        'refused',
        'runner-lost',
        'secrets-not-allowed',
        'timed-out',
        'unprepared',
        'unfetched',
        'unprovisioned',
        'usage-limited',
      ].sort(),
    );
  });

  it('counts attempts for the failures that end repeated attempts, the provisioning ones too (R5-04)', () => {
    const counting = [
      'exited',
      'unprepared',
      'refused',
      'unprovisioned',
      'start-gate-unanswered',
      'runner-lost',
      'timed-out',
      'unfetched',
      'cancelled',
    ].filter((code) => RunFailure.of(code).countsAttempts);

    expect(counting).toEqual([
      'unprovisioned',
      'start-gate-unanswered',
      'runner-lost',
      'timed-out',
      'unfetched',
    ]);
  });

  it.each([
    ['exited', 'work'],
    ['timed-out', 'work'],
    ['secrets-not-allowed', 'infrastructure'],
    ['refused', 'refused'],
    ['unprepared', 'setup'],
    ['unfetched', 'infrastructure'],
    ['unprovisioned', 'infrastructure'],
    ['start-gate-unanswered', 'infrastructure'],
    ['runner-lost', 'infrastructure'],
    ['cancelled', 'cancelled'],
  ])('says a run that ended %s failed for %s', (code, cause) => {
    expect(RunFailure.of(code).cause).toBe(cause);
  });

  it('says a run cancelled as a whole, with no failure of its own, was cancelled', () => {
    expect(RunFailure.causeOfEnding({ cancelled: true, failure: null })).toBe(
      'cancelled',
    );
    expect(
      RunFailure.causeOfEnding({ cancelled: false, failure: 'runner-lost' }),
    ).toBe('infrastructure');
  });

  it('says a cancelled run that names a failure in its own work stopped in that work, not by a cancellation', () => {
    expect(
      RunFailure.causeOfEnding({ cancelled: true, failure: 'timed-out' }),
    ).toBe('work');
    expect(
      RunFailure.causeOfEnding({ cancelled: true, failure: 'cancelled' }),
    ).toBe('cancelled');
    expect(
      RunFailure.causeOfEnding({ cancelled: true, failure: 'runner-lost' }),
    ).toBe('cancelled');
  });

  it('knows no cause for a run that did not fail, or that its task superseded', () => {
    expect(
      RunFailure.causeOfEnding({ cancelled: false, failure: null }),
    ).toBeNull();
    expect(
      RunFailure.causeOfEnding({ cancelled: false, failure: 'superseded' }),
    ).toBeNull();
    expect(
      RunFailure.causeOfEnding({ cancelled: false, failure: 'exploded' }),
    ).toBeNull();
  });

  it('rejects a code nobody knows', () => {
    expect(() => RunFailure.of('exploded')).toThrow(InvalidRunOutcomeError);
  });

  it('never ends a run as superseded, which only its task decides', () => {
    expect(() => RunFailure.of('superseded')).toThrow(InvalidRunOutcomeError);
  });
});
