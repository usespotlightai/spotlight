import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import {
  DIGEST_READERS,
  filesTasks,
  USAGE_DETECTOR_RULES,
  USAGE_DETECTORS,
} from '@maintenance/domain/value-objects/usage-detector';
import { describe, expect, it } from 'vitest';

describe('the detectors that read run digests', () => {
  it('each needs a digest shape no newer than the one Spotlight digests', () => {
    for (const detector of DIGEST_READERS) {
      expect(USAGE_DETECTOR_RULES[detector].digestShape).toBeLessThanOrEqual(
        DIGEST_SHAPE,
      );
    }
  });
});

describe('the detectors whose patterns go to the team', () => {
  it('are only the hand-off bounce, where the fix is an agreement between people', () => {
    expect(
      USAGE_DETECTORS.filter(
        (detector) => USAGE_DETECTOR_RULES[detector].type === 'process',
      ),
    ).toEqual(['hand-off-bounce']);
  });

  it('leave slow setup to a task, since its fix is a change to the setup', () => {
    expect(filesTasks('slow-setup')).toBe(true);
  });
});
