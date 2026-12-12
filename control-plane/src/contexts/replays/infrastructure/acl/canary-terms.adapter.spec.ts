import {
  CANARY_PASSES,
  CANARY_SHARE_RANGE,
  canaryPassOf,
} from '@replays/domain/value-objects/canary-state';
import { ReplaysCanaryTerms } from '@replays/infrastructure/acl/canary-terms.adapter';
import { describe, expect, it } from 'vitest';

describe('ReplaysCanaryTerms', () => {
  it('publishes the passes and share range the canary itself takes', () => {
    expect(new ReplaysCanaryTerms().terms()).toEqual({
      passes: CANARY_PASSES,
      share: CANARY_SHARE_RANGE,
    });
  });

  it('reads a written pass it takes, and only suggests on one it does not', () => {
    expect(canaryPassOf('merge')).toBe('merge');
    expect(canaryPassOf('deploy')).toBe('suggest');
  });
});
