import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  calibrationJudgingsOf,
  judgingCost,
  runsPaidBy,
} from '@replays/domain/services/judging-price';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type {
  PatternFailureKind,
  PatternProof,
  PatternReproduction,
} from '@replays/domain/value-objects/pattern-aim.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

/**
 * What a search set out to replay, fixed when it started: its tasks, split
 * into the pattern's own and the other ones that guard against regressions,
 * how often each is replayed, and how many candidates it may try. Runs is the
 * most replay runs that takes; expected prices them by a run of the live
 * config, as its seed measured it, else as its observed runs priced it before
 * the search (R10-24), and never says more than the ceiling. Only when neither
 * is known does it fall back to the ceiling's planned share of a run.
 * Judging prices a session of the station's judge on the runs that expected
 * pays for, the calibration's runs once more (R10-13), and each mark of the
 * pattern's claim on every run (R11-P1-78). The ceiling covers
 * both (R10-21): runs spend it but what it keeps for judging, and the two
 * together never say more than it.
 */
export interface SearchPlan {
  readonly patternTasks: number;
  readonly otherTasks: number;
  readonly heldOutTasks: number;
  readonly repeats: number;
  readonly seedRepeats: number;
  readonly candidates: number;
  readonly runs: number;
  readonly expected: Money;
  readonly judging: Money | null;
  readonly ceiling: Money;
}

// Where a pattern search stands on its pattern: whether its seed reproduced it on the pattern's tasks, and how it proves a fix.
export interface SearchPatternStanding {
  readonly proof: PatternProof;
  readonly reproduction: PatternReproduction | null;
  readonly failureKind: PatternFailureKind | null;
}

const tasksIn = (
  entries: readonly { readonly taskId: TaskId }[],
): ReadonlyMap<string, TaskId> =>
  new Map(entries.map((each) => [each.taskId.value, each.taskId]));

// What a run of the live config costs for the plan: the seed's measure, else the observed price, else the ceiling's split.
const plannedRunPrice = (search: Search, observed: Money | null): Money => {
  const split = search.perRunCost;

  return (
    search.seedPerRunCost ??
    (observed?.sameCurrencyAs(split) && observed.amount > 0 ? observed : split)
  );
};

// Judging the planned runs, but no more than the ceiling leaves beside them: a search stops once both reach it.
const withinCeiling = (judging: Money, runs: Money, ceiling: Money): Money => {
  if (!judging.sameCurrencyAs(ceiling)) {
    return judging;
  }

  const left = runs.leftUnder(ceiling);

  return judging.isWithin(left) ? judging : left;
};

export const searchPlanOf = (
  search: Search,
  judgingPerSession: Money | null,
  observedPerRun: Money | null = null,
): SearchPlan => {
  const { split, budget, aim } = search;
  const searched = tasksIn(split.searched);
  const heldOut = tasksIn(split.heldOut);
  const pattern = [...searched.values(), ...heldOut.values()].filter(
    (task) => aim?.isPatternTask(task) ?? false,
  ).length;
  const candidates = search.iterationLimit * budget.perIteration;
  const runs =
    split.runs * budget.seedRepeats +
    candidates * split.searched.length * budget.repeats +
    budget.perIteration * split.heldOut.length * budget.repeats;
  const perRun = plannedRunPrice(search, observedPerRun);
  const priced = perRun.scaled(runs, 1);
  const runCeiling = budget.runCeiling;
  const expected = priced.isWithin(runCeiling) ? priced : runCeiling;
  const judged = Math.min(runs, runsPaidBy(expected, perRun));
  const seedRuns = split.runs * budget.seedRepeats;
  const judging =
    judgingPerSession &&
    judgingCost(
      judgingPerSession,
      judged * (1 + (aim?.claimMarksPerRun ?? 0)) +
        (search.calibrates
          ? calibrationJudgingsOf(Math.min(seedRuns, judged), split.runs) -
            Math.min(seedRuns, judged)
          : 0),
    );

  return {
    patternTasks: pattern,
    otherTasks: searched.size + heldOut.size - pattern,
    heldOutTasks: heldOut.size,
    repeats: budget.repeats,
    seedRepeats: budget.seedRepeats,
    candidates,
    runs,
    expected,
    judging: judging && withinCeiling(judging, expected, budget.ceiling),
    ceiling: budget.ceiling,
  };
};

export const searchPatternStandingOf = (
  search: Search,
): SearchPatternStanding | null => {
  const { aim } = search;

  return aim
    ? {
        proof: aim.proof,
        reproduction: aim.reproduction,
        failureKind: aim.failureKind,
      }
    : null;
};
