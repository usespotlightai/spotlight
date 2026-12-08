import {
  CALIBRATION_JUDGINGS,
  judgingCost,
  runsPaidBy,
} from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';

/**
 * What a calibration a person starts would replay, before it starts: every
 * task of the replay set, each twice, under the ceiling of the line's
 * replay_check. Expected prices the runs by a run of the live config and never
 * says more than the ceiling; judging prices each run the ceiling pays for,
 * judged twice, and comes on top of it. Both are null until the live config
 * is priced, judging also until its judge is.
 */
export interface CalibrationPlan {
  readonly tasks: number;
  readonly repeats: number;
  readonly runs: number;
  readonly expected: Money | null;
  readonly judging: Money | null;
  readonly ceiling: Money;
}

export const calibrationPlanOf = (plan: {
  readonly tasks: number;
  readonly repeats: number;
  readonly perRun: Money | null;
  readonly judgingPerSession: Money | null;
  readonly ceiling: Money;
}): CalibrationPlan => {
  const { tasks, repeats, perRun, judgingPerSession, ceiling } = plan;
  const runs = tasks * repeats;

  if (!perRun) {
    return { tasks, repeats, runs, expected: null, judging: null, ceiling };
  }

  const priced = perRun.scaled(runs, 1).roundedUpToCent();
  const expected = priced.isWithin(ceiling) ? priced : ceiling;
  const judged = Math.min(runs, runsPaidBy(expected, perRun));

  return {
    tasks,
    repeats,
    runs,
    expected,
    judging:
      judgingPerSession &&
      judgingCost(judgingPerSession, judged * CALIBRATION_JUDGINGS),
    ceiling,
  };
};
