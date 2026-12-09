import { calibrationPlanOf } from '@replays/domain/services/calibration-plan';
import { Money } from '@replays/domain/value-objects/money.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number): Money => Money.of(amount, 'USD');

describe('calibrationPlanOf', () => {
  it('prices every task twice by a run of the live config, and judges each run twice within the ceiling', () => {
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
    expect(plan.judging?.amount).toBeCloseTo(18);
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
