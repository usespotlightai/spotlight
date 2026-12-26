// Searches of many sizes and prices, and what a start answers each under a ceiling; the oracles of search ceilings share them.
import { aSet, sha256 } from '@replays/domain/replays.fake-spec';
import {
  type ConfigPrice,
  judgedSearchBudget,
  patternSearchCeiling,
  patternSeedRuns,
  searchShortfall,
  type SearchShortfallInput,
} from '@replays/domain/services/comparable-sample';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';

const usd = (amount: number): Money => Money.of(amount, 'USD');

export interface PlannedSearch {
  readonly tasks: number;
  readonly iterations: number;
  readonly perIteration: number;
  readonly repeats: number;
  readonly agent: boolean;
  // What a run costs, the dear ones as a multiple of it, and what judging a run once costs; null while no judge is priced.
  readonly run: number;
  readonly dear: number;
  readonly judging: number | null;
  readonly calibratedTasks: number | null;
  readonly patternTasks: number;
  readonly claimMarks: number;
}

export const PLANNED_SEARCHES: readonly PlannedSearch[] = [12, 20, 30].flatMap(
  (tasks) =>
    [1, 3].flatMap((iterations) =>
      [1, 2].flatMap((perIteration) =>
        [1, 3].flatMap((repeats) =>
          [true, false].flatMap((agent) =>
            [0.41, 0.05, 1.63].flatMap((run) =>
              [1, 2.2].flatMap((dear) =>
                [null, 0.03, 0.45, 2.56].flatMap((judging) =>
                  [null, 10].flatMap((calibratedTasks) =>
                    [
                      { patternTasks: 0, claimMarks: 0 },
                      { patternTasks: 6, claimMarks: 1 },
                      { patternTasks: 12, claimMarks: 1 },
                    ].map((pattern) => ({
                      tasks,
                      iterations,
                      perIteration,
                      repeats,
                      agent,
                      run,
                      dear,
                      judging,
                      calibratedTasks,
                      ...pattern,
                    })),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
);

export type Answer = 'too low to plan' | 'enough' | Money;

const SPLITS = new Map<number, HeldOutSplit>();

const splitOf = (tasks: number): HeldOutSplit => {
  const known = SPLITS.get(tasks);

  if (known) {
    return known;
  }

  const drawn = HeldOutSplit.drawn({
    searchId: SearchId.of('search_1'),
    entries: aSet(tasks).entries,
    hash: sha256,
  });

  if (typeof drawn === 'string') {
    throw new Error('Too few tasks to split');
  }

  SPLITS.set(tasks, drawn);

  return drawn;
};

// What such a search asks of its ceiling.
export const needOf = (
  history: PlannedSearch,
  ceiling: number,
): SearchShortfallInput => {
  const price: ConfigPrice = {
    kind: 'priced',
    perRun: usd(history.run),
    p90: usd(history.run * history.dear),
    from: 'replay',
    judging: history.judging === null ? null : usd(history.judging),
  };

  return {
    budget: SearchBudget.of({
      ceiling: usd(ceiling),
      iterations: history.iterations,
      perIteration: history.perIteration,
      repeats: history.repeats,
      agentRuns: history.agent,
    }),
    split: splitOf(history.tasks),
    calibrates: history.calibratedTasks !== null,
    price,
    calibrationTasks: history.calibratedTasks,
    patternTasks: history.patternTasks,
    claimMarks: history.claimMarks,
  };
};

type Refused = {
  readonly for: 'the search' | 'the pattern';
  readonly needed: Money;
};

// As a start asks it: under this ceiling, may the search go, and what stops it?
export const answerAt = (
  history: PlannedSearch,
  ceiling: number,
): 'too low to plan' | 'enough' | Refused => {
  const need = needOf(history, ceiling);
  const { split, calibrates } = need;
  const budget = judgedSearchBudget(
    need.budget,
    split,
    calibrates,
    need.price,
    need.claimMarks,
  );

  if (!budget.affords(split, calibrates)) {
    return 'too low to plan';
  }

  const short = searchShortfall({ ...need, budget });

  if (short) {
    return { for: 'the search', needed: short.needed };
  }

  // The pattern's pairs refuse a search apart, once nothing else does.
  const pattern =
    history.patternTasks > 0
      ? patternSearchCeiling({
          ...need,
          budget,
          cost: usd(history.run).scaled(
            patternSeedRuns(history.patternTasks, budget.seedRepeats),
            1,
          ),
        })
      : null;

  return pattern ? { for: 'the pattern', needed: pattern } : 'enough';
};

export const askedAt = (history: PlannedSearch, ceiling: number): Answer => {
  const answer = answerAt(history, ceiling);

  return typeof answer === 'string' ? answer : answer.needed;
};
