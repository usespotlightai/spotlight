import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import {
  type ConfigPrice,
  replayJudgingPart,
} from '@replays/domain/services/comparable-sample';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { judgingCost } from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';
import { baselineRepeatsFor } from '@replays/domain/value-objects/replay-repeats';
import type { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import {
  plannedRunsCost,
  withRunHeadroom,
} from '@replays/domain/value-objects/run-headroom';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/**
 * What a replay check replays: the runs of its set it does not reuse from a
 * search, each `repeats` times, and, when it measures against a baseline of
 * its own, the live config on them `baselineRepeats` times. The ceiling is
 * the line's, which the two share, so the cost of repeats is in it.
 */
export interface ReplayCheckPlan {
  readonly tasks: number;
  // Of them, the tasks of the pattern its pull request fixes.
  readonly patternTasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
  readonly ceiling: Money;
}

export const replayCheckPlanOf = (
  check: ReplayCheck,
  entries: readonly { readonly runId: RunId; readonly taskId: TaskId }[],
): ReplayCheckPlan => {
  const subset = check.runSubsetIn(entries.map((each) => each.runId));
  const replayed = subset
    ? entries.filter((each) => subset.some((run) => run.equals(each.runId)))
    : entries;
  const own = check.needsOwnBaseline;

  return {
    tasks: replayed.length,
    patternTasks: replayed.filter(
      (each) => check.aim?.isPatternTask(each.taskId) ?? false,
    ).length,
    repeats: check.repeats,
    baselineRepeats: own ? check.baselineRepeats : null,
    ceiling: check.threshold.ceiling,
  };
};

/**
 * What a check about to start would replay: the runs of its set that no
 * reused search replay covers, and the repeats of its own baseline, which it
 * needs only when it reuses none.
 */
export const checkReplaysOf = (input: {
  readonly setRuns: readonly RunId[];
  readonly reused: ReusedReplays | null;
  readonly repeats: number;
}): { readonly tasks: number; readonly baselineRepeats: number | null } => {
  const { reused } = input;

  return reused
    ? {
        tasks: input.setRuns.filter((run) => !reused.covers(run)).length,
        baselineRepeats: null,
      }
    : {
        tasks: input.setRuns.length,
        baselineRepeats: baselineRepeatsFor(input.repeats),
      };
};

// The runs a check replays to compare the change on as many tasks as the gain test does.
const checkRunsOf = (input: {
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
}): number =>
  Math.min(MIN_PAIRED_TASKS, input.tasks) *
  (input.repeats + (input.baselineRepeats ?? 0));

// Judging those runs once each, inside the check's ceiling; null until the station's judge is priced (R10-13).
export const checkJudgingOf = (input: {
  readonly perSession: Money | null;
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
}): Money | null =>
  input.perSession && judgingCost(input.perSession, checkRunsOf(input));

/**
 * What a check needs to compare the change with the live config on as many
 * tasks as the gain test does, each run priced like a live one, with judging
 * them inside the same ceiling: null when its ceiling pays for that, or when
 * no run of the live config was priced yet.
 */
export const checkShortfallOf = (input: {
  readonly ceiling: Money;
  readonly perRun: Money | null;
  readonly perSession: Money | null;
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
}): Money | null => {
  const needed = checkNeedOf(input);

  return needed === null || needed.isWithin(input.ceiling) ? null : needed;
};

// What these runs of a check cost, at the price every sized ceiling plans runs at where their spread is known (R11-P1-83), and judging each once inside the same ceiling.
export const checkCostOf = (input: {
  readonly perRun: Money;
  readonly p90?: Money | null;
  readonly perSession: Money | null;
  readonly runs: number;
}): Money => {
  const replays = (
    input.p90
      ? plannedRunsCost({ perRun: input.perRun, p90: input.p90 }, input.runs)
      : withRunHeadroom(input.perRun, input.runs)
  ).roundedUpToCent();
  const judging = input.perSession && judgingCost(input.perSession, input.runs);

  return judging?.sameCurrencyAs(replays) ? replays.plus(judging) : replays;
};

// What a check's runs on as many tasks as the gain test needs, and judging them, cost together; null until a run of the live config is priced.
const checkNeedOf = (input: {
  readonly ceiling: Money;
  readonly perRun: Money | null;
  readonly perSession: Money | null;
  readonly tasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
}): Money | null => {
  const { perRun } = input;

  return perRun === null || !perRun.sameCurrencyAs(input.ceiling)
    ? null
    : checkCostOf({
        perRun,
        perSession: input.perSession,
        runs: checkRunsOf(input),
      });
};

// The part of a check replay's ceiling kept for judging its runs once each.
export const checkJudgingPart = (
  ceiling: Money,
  price: ConfigPrice | null,
): Money => replayJudgingPart(ceiling, price, 1);
