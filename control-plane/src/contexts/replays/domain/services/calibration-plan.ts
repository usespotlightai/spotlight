import {
  calibrationJudgingsOf,
  judgingCost,
  runsPaidBy,
} from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';

/**
 * What a calibration a person starts would replay, before it starts: every
 * task of the replay set, each twice, under the ceiling of the line's
 * replay_check. The ceiling pays for the runs and for judging them (R10-21):
 * expected prices the runs by a run of the live config and never says more
 * than what the ceiling leaves runs once judging's part is kept; judging
 * prices each of those runs judged twice, and the work of each original
 * people sent back once (R11-P3-18), and with expected stays within the
 * ceiling. Both are null until the live config is priced, judging also until
 * its judge is.
 */
export interface CalibrationPlan {
  readonly tasks: number;
  readonly repeats: number;
  readonly runs: number;
  readonly expected: Money | null;
  // A run of the live config as it was priced; null until it is.
  readonly perRun: Money | null;
  // The runs the ceiling pays for at that price beside judging them, when fewer than it plans (R11-P3-16); null otherwise.
  readonly paidRuns: number | null;
  readonly judging: Money | null;
  readonly ceiling: Money;
  // What a start needs when the ceiling cannot pay for it; null when it can.
  readonly needed: Money | null;
}

export const calibrationPlanOf = (plan: {
  readonly tasks: number;
  readonly repeats: number;
  readonly perRun: Money | null;
  readonly judgingPerSession: Money | null;
  // The part of the ceiling kept for judging, which runs may not spend.
  readonly judgingPart: Money;
  readonly ceiling: Money;
  // What a start needs, runs and judging together; null until priced.
  readonly startNeed?: Money | null;
}): CalibrationPlan => {
  const { tasks, repeats, perRun, judgingPerSession, judgingPart, ceiling } =
    plan;
  const runs = tasks * repeats;
  const needed =
    plan.startNeed && !plan.startNeed.isWithin(ceiling) ? plan.startNeed : null;

  if (!perRun) {
    return {
      tasks,
      repeats,
      runs,
      expected: null,
      perRun: null,
      paidRuns: null,
      judging: null,
      ceiling,
      needed,
    };
  }

  const forRuns = judgingPart.leftUnder(ceiling);
  const priced = perRun.scaled(runs, 1).roundedUpToCent();
  const expected = priced.isWithin(forRuns) ? priced : forRuns;
  const judged = Math.min(runs, runsPaidBy(expected, perRun));
  const judging =
    judgingPerSession &&
    judgingCost(judgingPerSession, calibrationJudgingsOf(judged, tasks));
  const leftToJudge = expected.leftUnder(ceiling);

  return {
    tasks,
    repeats,
    runs,
    expected,
    perRun,
    paidRuns: priced.isWithin(forRuns)
      ? null
      : Math.floor(forRuns.amount / perRun.amount),
    judging: judging && (judging.isWithin(leftToJudge) ? judging : leftToJudge),
    ceiling,
    needed,
  };
};
