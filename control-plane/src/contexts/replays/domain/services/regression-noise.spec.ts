import {
  noiseFlagRateOf,
  noiseRegressionsOf,
} from '@replays/domain/services/regression-noise';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

describe('noiseRegressionsOf', () => {
  it('allows more regressions on more tasks, and on noisier stations', () => {
    const quiet = { discordance: 0.05, repeats: TWO_A_SIDE };
    const noisy = { discordance: 0.3, repeats: TWO_A_SIDE };

    expect(noiseRegressionsOf(noisy, 16)).toBeGreaterThanOrEqual(1);
    expect(noiseRegressionsOf(noisy, 60)).toBeGreaterThan(
      noiseRegressionsOf(noisy, 16),
    );
    expect(noiseRegressionsOf(noisy, 60)).toBeGreaterThan(
      noiseRegressionsOf(quiet, 60),
    );
  });

  it('allows none where one replay a side can never flag a task', () => {
    expect(
      noiseFlagRateOf({
        discordance: 0.3,
        repeats: { candidate: 1, seed: 1 },
      }),
    ).toBe(0);
    expect(
      noiseRegressionsOf(
        { discordance: 0.3, repeats: { candidate: 1, seed: 1 } },
        27,
      ),
    ).toBe(0);
  });

  it('reads a measured discordance of 0 at the floor, as luck over few tasks', () => {
    expect(
      noiseFlagRateOf({ discordance: 0, repeats: TWO_A_SIDE }),
    ).toBeCloseTo(noiseFlagRateOf({ discordance: 0.05, repeats: TWO_A_SIDE }));
  });

  it('allows no more than the tasks compared', () => {
    expect(
      noiseRegressionsOf({ discordance: 0.5, repeats: TWO_A_SIDE }, 3),
    ).toBeLessThanOrEqual(3);
    expect(
      noiseRegressionsOf({ discordance: 0.5, repeats: TWO_A_SIDE }, 0),
    ).toBe(0);
  });
});
