import { UnknownRunAttemptError } from '@change-review/domain/exceptions/unknown-run-attempt.error';
import { RunAttempt } from '@change-review/domain/value-objects/run-attempt.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const RUN = { id: RunId.of('run-1'), attempt: 2 };

describe('RunAttempt', () => {
  it.each([1, 2])('is attempt %s of a run attempted twice', (number) => {
    expect(RunAttempt.of(RUN, number).number).toBe(number);
  });

  it.each([0, -1, 1.5, 3, Number.NaN])(
    'is never attempt %s of a run attempted twice',
    (number) => {
      expect(() => RunAttempt.of(RUN, number)).toThrow(UnknownRunAttemptError);
    },
  );
});
