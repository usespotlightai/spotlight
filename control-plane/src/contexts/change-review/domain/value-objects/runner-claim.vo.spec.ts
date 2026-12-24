import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T09:00:00.000Z');

describe('RunnerClaim', () => {
  it('has nothing to renew or to undo while no runner has it', () => {
    expect(() => RunnerClaim.none().renewed(NOW)).toThrow(
      InconsistentStateError,
    );
    expect(() => RunnerClaim.none().unclaimed()).toThrow(
      InconsistentStateError,
    );
  });
});
