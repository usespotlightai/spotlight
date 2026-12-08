import { calibrationPlanOf } from '@replays/domain/services/calibration-plan';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number): Money => Money.of(amount, 'USD');

describe('calibrationPlanOf', () => {
  it('prices every task twice by a run of the live config, and judges each run twice on top', () => {
    const plan = calibrationPlanOf({
      tasks: 30,
      repeats: 2,
      perRun: usd(0.28),
      judgingPerSession: usd(0.15),
      ceiling: usd(20),
    });

    expect(plan).toMatchObject({ tasks: 30, repeats: 2, runs: 60 });
    expect(plan.expected?.amount).toBeCloseTo(16.8);
    expect(plan.judging?.amount).toBeCloseTo(18);
  });

  it('never expects more than the ceiling, and judges only the runs the ceiling pays for', () => {
    const plan = calibrationPlanOf({
      tasks: 30,
      repeats: 2,
      perRun: usd(0.5),
      judgingPerSession: usd(0.1),
      ceiling: usd(6),
    });

    expect(plan.expected?.amount).toBe(6);
    expect(plan.judging?.amount).toBeCloseTo(2.4);
  });

  it('says no price until the live config is priced', () => {
    expect(
      calibrationPlanOf({
        tasks: 12,
        repeats: 2,
        perRun: null,
        judgingPerSession: usd(0.1),
        ceiling: usd(6),
      }),
    ).toMatchObject({ runs: 24, expected: null, judging: null });
  });

  it('leaves judging unpriced until the judge is', () => {
    expect(
      calibrationPlanOf({
        tasks: 12,
        repeats: 2,
        perRun: usd(0.1),
        judgingPerSession: null,
        ceiling: usd(6),
      }).judging,
    ).toBeNull();
  });
});
