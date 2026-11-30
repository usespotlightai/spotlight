import { DIGEST_SHAPE } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  DIGEST_DETECTORS,
  USAGE_DETECTOR_RULES,
} from '@maintenance/domain/value-objects/usage-detector';
import { describe, expect, it } from 'vitest';

describe('the digest detectors', () => {
  it('each needs a digest shape no newer than the one Spotlight digests', () => {
    for (const detector of DIGEST_DETECTORS) {
      expect(USAGE_DETECTOR_RULES[detector].digestShape).toBeLessThanOrEqual(
        DIGEST_SHAPE,
      );
    }
  });
});
