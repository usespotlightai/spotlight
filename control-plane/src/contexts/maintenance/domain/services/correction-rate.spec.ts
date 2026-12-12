import { correctionRatesOf } from '@maintenance/domain/services/correction-rate';
import { describe, expect, it } from 'vitest';

describe('the corrections per run of two windows', () => {
  it('gives each rate and no verdict, which is Insights’ to give', () => {
    expect(
      correctionRatesOf(
        { corrections: 30, runs: 40 },
        { corrections: 1, runs: 40 },
      ),
    ).toEqual({ before: 0.75, after: 0.025 });
  });

  it('has no rate for a window without runs', () => {
    expect(
      correctionRatesOf(
        { corrections: 0, runs: 0 },
        { corrections: 2, runs: 4 },
      ),
    ).toEqual({ before: null, after: 0.5 });
  });
});
