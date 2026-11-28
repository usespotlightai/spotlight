import { correctionRateChange } from '@maintenance/domain/services/correction-rate';
import { describe, expect, it } from 'vitest';

describe('a correction rate change', () => {
  it('needs 5 runs on each side', () => {
    expect(
      correctionRateChange(
        { corrections: 4, runs: 4 },
        { corrections: 0, runs: 20 },
      ).verdict,
    ).toBe('insufficient');
  });

  it('is better when corrections per run clearly fell', () => {
    expect(
      correctionRateChange(
        { corrections: 30, runs: 40 },
        { corrections: 1, runs: 40 },
      ),
    ).toEqual({ before: 0.75, after: 0.025, verdict: 'better' });
  });

  it('is worse when they clearly rose', () => {
    expect(
      correctionRateChange(
        { corrections: 1, runs: 40 },
        { corrections: 30, runs: 40 },
      ).verdict,
    ).toBe('worse');
  });

  it('is unchanged within the noise', () => {
    expect(
      correctionRateChange(
        { corrections: 5, runs: 20 },
        { corrections: 4, runs: 20 },
      ).verdict,
    ).toBe('unchanged');
  });
});
