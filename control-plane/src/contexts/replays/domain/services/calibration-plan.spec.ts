import { calibrationPlanOf } from '@replays/domain/services/calibration-plan';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number): Money => Money.of(amount, 'USD');

describe('calibrationPlanOf', () => {
  it('prices every task twice by a run of the live config, and judges each run twice and each original’s own work once within the ceiling', () => {
    const plan = calibrationPlanOf({
      tasks: 30,
      repeats: 2,
      perRun: usd(0.28),
      judgingPerSession: usd(0.15),
      judgingPart: usd(20.68),
      ceiling: usd(40),
    });

    expect(plan).toMatchObject({ tasks: 30, repeats: 2, runs: 60 });
    expect(plan.expected?.amount).toBeCloseTo(16.8);
    // 120 judgings of runs and 30 of the originals’ own work (R11-P3-18).
    expect(plan.judging?.amount).toBeCloseTo(22.5);
  });

  it('expects at most what the ceiling leaves runs, and with judging never says more than the ceiling (R10-21)', () => {
    const plan = calibrationPlanOf({
      tasks: 30,
      repeats: 2,
      perRun: usd(0.5),
      judgingPerSession: usd(0.1),
      judgingPart: usd(1.71),
      ceiling: usd(6),
    });

    expect(plan.expected?.amount).toBeCloseTo(4.29);
    expect(plan.judging?.amount).toBeCloseTo(1.71);
  });

  // r11-a Code Review (R11-P3-16): "60 runs, about $4.57" read as $0.076 a run, when a run cost $0.18.
  it('says what a run costs and how many of its runs the ceiling pays for, when that is fewer than it plans', () => {
    const plan = calibrationPlanOf({
      tasks: 30,
      repeats: 2,
      perRun: usd(0.184),
      judgingPerSession: usd(0.05),
      judgingPart: usd(6.43),
      ceiling: usd(11),
    });

    expect(plan.perRun).toEqual(usd(0.184));
    expect(plan.paidRuns).toBe(24);
    expect(
      calibrationPlanOf({
        tasks: 30,
        repeats: 2,
        perRun: usd(0.05),
        judgingPerSession: usd(0.05),
        judgingPart: usd(6.43),
        ceiling: usd(11),
      }).paidRuns,
    ).toBeNull();
  });

  it('states what a start needs only when the ceiling cannot pay for it (R11 F11)', () => {
    const planned = (startNeed: Money) =>
      calibrationPlanOf({
        tasks: 26,
        repeats: 2,
        perRun: usd(0.11),
        judgingPerSession: null,
        judgingPart: usd(2.27),
        ceiling: usd(8),
        startNeed,
      }).needed;

    expect(planned(usd(31.82))).toEqual(usd(31.82));
    expect(planned(usd(7.5))).toBeNull();
  });

  it('lets runs spend the whole ceiling while nothing is kept for judging', () => {
    expect(
      calibrationPlanOf({
        tasks: 30,
        repeats: 2,
        perRun: usd(0.5),
        judgingPerSession: null,
        judgingPart: usd(0),
        ceiling: usd(6),
      }).expected?.amount,
    ).toBe(6);
  });

  it('says no price until the live config is priced', () => {
    expect(
      calibrationPlanOf({
        tasks: 12,
        repeats: 2,
        perRun: null,
        judgingPerSession: usd(0.1),
        judgingPart: usd(0),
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
        judgingPart: usd(0),
        ceiling: usd(6),
      }).judging,
    ).toBeNull();
  });
});
