import { RunnerClaim } from '@change-review/domain/value-objects/runner-claim.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T09:00:00.000Z');

describe('RunnerClaim', () => {
  it('has nothing to renew or to undo while no runner has it', () => {
    expect(() => RunnerClaim.none().renewed(NOW)).toThrow(
      'has no claim to renew',
    );
    expect(() => RunnerClaim.none().unclaimed()).toThrow(
      'has no claim to undo',
    );
  });
});
