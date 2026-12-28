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
        perRun: null,
        paidRuns: null,
        judging: usd(18),
        ceiling: usd(40),
        needed: null,
        resumes: null,
        refusal: null,
        raise: null,
        judge: {
          judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
          heldBecause: null,
        },
      }),
    ).toBe(
      '30 tasks, 2 repeats: 60 runs at about $16.80 plus $18.00 for judging, within the $40.00 limit.',
    );
  });

  // r11-a Code Review (R11-P3-16): "60 runs, about $4.57 plus $6.43 to judge" read as $0.076 a run, when a run cost $0.18.
  it('says what a run costs and how many the ceiling pays for, when that is fewer than it plans', () => {
    expect(
      calibrationPlanText({
        stationId: 's',
        tasks: 30,
        repeats: 2,
        runs: 60,
        expected: usd(4.57),
        perRun: usd(0.184),
        paidRuns: 24,
        judging: usd(6.43),
        ceiling: usd(11),
        needed: null,
        resumes: null,
        refusal: null,
        raise: null,
        judge: {
          judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
          heldBecause: null,
        },
      }),
    ).toBe(
      '30 tasks, 2 repeats: 60 runs at about $0.18 each. The $11.00 limit covers 24 plus judging.',
    );
  });

  it('says what a start needs when the ceiling cannot pay for it (R11 F11)', () => {
    expect(
      calibrationPlanText({
        stationId: 's',
        tasks: 26,
        repeats: 2,
        runs: 52,
        expected: usd(5.73),
        perRun: null,
        paidRuns: null,
        judging: usd(2.27),
        ceiling: usd(8),
        needed: usd(31.82),
        resumes: null,
        refusal:
          'A calibration needs about 31.82 USD, over the 8.00 USD replay_check ceiling.',
        raise: null,
        judge: {
          judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
          heldBecause: null,
        },
      }),
    ).toBe(
      'Estimated cost for 26 tasks, 2 repeats: 52 runs including judging: $31.82. This exceeds the $8.00 limit.',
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
        perRun: null,
        paidRuns: null,
        judging: null,
        ceiling: usd(6),
        needed: null,
        resumes: null,
        refusal: null,
        raise: null,
        judge: {
          judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
          heldBecause: null,
        },
      }),
    ).toBe(
      'Planned replays: 1 task, 2 repeats: 2 runs. Spending limit: $6.00. Costs with no price don’t count toward this limit. Only two runs go at a time until one has a price, so calibration may take longer.',
    );
  });

  it('says a start resumes the paused calibration, with the runs it has left and what they need', () => {
    const paused = {
      stationId: 's',
      tasks: 10,
      repeats: 2,
      runs: 20,
      expected: usd(5),
      perRun: null,
      paidRuns: null,
      judging: null,
      ceiling: usd(3),
      needed: null,
      resumes: { replayId: 'replay_1', runs: 9, needed: usd(2.6) },
      refusal: null,
      raise: null,
      judge: {
        judgedBy: 'Judged by claude-opus-5-5 (high) on profile careful.',
        heldBecause: null,
      },
    };

    expect(calibrationPlanText(paused)).toBe(
      'Resumes the paused calibration: 9 runs left, about $2.60.',
    );
    expect(
      calibrationPlanText({
        ...paused,
        resumes: { replayId: 'replay_1', runs: 1, needed: null },
      }),
    ).toBe('Resumes the paused calibration: 1 run left.');
  });
});
