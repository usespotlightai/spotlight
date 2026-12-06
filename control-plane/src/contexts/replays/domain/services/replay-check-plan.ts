import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

/**
 * What a replay check replays: the runs of its set it does not reuse from a
 * search, each `repeats` times, and, when it measures against a baseline of
 * its own, the live config on them `baselineRepeats` times. The ceiling is
 * the most the two may spend together, so the cost of repeats is in it.
 */
export interface ReplayCheckPlan {
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
  readonly ceiling: Money;
}

export const replayCheckPlanOf = (
  check: ReplayCheck,
  setRuns: readonly RunId[],
): ReplayCheckPlan => {
  const tasks = (check.runSubsetIn(setRuns) ?? setRuns).length;
  const own = check.needsOwnBaseline;

  return {
    tasks,
    repeats: check.repeats,
    baselineRepeats: own ? check.baselineRepeats : null,
    ceiling: own
      ? check.threshold.ceiling.plus(check.baselineCeiling)
      : check.threshold.ceiling,
  };
};
