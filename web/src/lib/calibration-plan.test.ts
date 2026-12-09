import { describe, expect, it } from 'vitest';

import { calibrationPlanText } from '@/lib/calibration-plan';

const usd = (amount: number) => ({ amount, currency: 'USD' });

describe('calibrationPlanText', () => {
  it('says the runs and judging them, both within the ceiling (R10-21)', () => {
    expect(
      calibrationPlanText({
        stationId: 's',
        tasks: 30,
        repeats: 2,
        runs: 60,
        expected: usd(16.8),
        judging: usd(18),
        ceiling: usd(40),
        refusal: null,
        raise: null,
      }),
    ).toBe(
      'Plan: 30 tasks, 2 repeats: 60 runs, about $16.80 plus $18.00 to judge, within the $40.00 ceiling.',
    );
  });

  it('says only the ceiling until the live config and its judge are priced', () => {
    expect(
      calibrationPlanText({
        stationId: 's',
        tasks: 1,
        repeats: 2,
        runs: 2,
        expected: null,
        judging: null,
        ceiling: usd(6),
        refusal: null,
        raise: null,
      }),
    ).toBe('Plan: 1 task, 2 repeats: 2 runs, up to the $6.00 ceiling.');
  });
});
