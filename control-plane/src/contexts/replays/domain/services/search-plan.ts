import type { Search } from '@replays/domain/aggregates/search.aggregate';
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
 * config, as its seed measured it, and never says more than the ceiling.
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
  readonly ceiling: Money;
}

// Where a pattern search stands on its pattern: whether its seed reproduced it on the pattern's tasks, and how it proves a fix.
export interface SearchPatternStanding {
  readonly proof: PatternProof;
  readonly reproduction: PatternReproduction | null;
  readonly failureKind: PatternFailureKind | null;
}

// The distinct tasks of these entries, by id.
const tasksIn = (
  entries: readonly { readonly taskId: TaskId }[],
): ReadonlyMap<string, TaskId> =>
  new Map(entries.map((each) => [each.taskId.value, each.taskId]));

export const searchPlanOf = (search: Search): SearchPlan => {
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
  const priced = search.perRunCost.scaled(runs, 1);

  return {
    patternTasks: pattern,
    otherTasks: searched.size + heldOut.size - pattern,
    heldOutTasks: heldOut.size,
    repeats: budget.repeats,
    seedRepeats: budget.seedRepeats,
    candidates,
    runs,
    expected: priced.isWithin(budget.ceiling) ? priced : budget.ceiling,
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
