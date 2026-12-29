import { InvalidDismissalReasonError } from '@work/domain/exceptions/invalid-dismissal-reason.error';
import { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import { describe, expect, it } from 'vitest';

describe('DismissalReason', () => {
  it('keeps what the person wrote, without the space around it', () => {
    expect(DismissalReason.of('  Too risky before the release \n').value).toBe(
      'Too risky before the release',
    );
  });

  it.each([null, undefined, '', '  \n'])('is none for %j', (raw) => {
    expect(DismissalReason.fromInput(raw)).toBeNull();
  });

  it('takes at most 500 characters', () => {
    expect(DismissalReason.of('a'.repeat(500)).value).toHaveLength(500);
    expect(() => DismissalReason.fromInput('a'.repeat(501))).toThrow(
      InvalidDismissalReasonError,
    );
  });
});
