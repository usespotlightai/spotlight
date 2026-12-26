import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';
import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { aBudget } from '@replays/domain/replays.fake-spec';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  MAX_CONCURRENCY,
  MAX_ITERATIONS,
  MAX_PER_ITERATION,
  SEARCH_CONCURRENCY,
  SearchBudget,
} from '@replays/domain/value-objects/search-budget.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const splitOf = (runs: number): HeldOutSplit => {
  const heldOutCount = Math.ceil(0.3 * runs);
  const entry = (at: number) => ({
    runId: RunId.of(`run_${at}`),
    taskId: TaskId.of(`task_${at}`),
  });

  return HeldOutSplit.rehydrate({
    searched: Array.from({ length: runs - heldOutCount }, (_, at) =>
      entry(heldOutCount + at),
    ),
    heldOut: Array.from({ length: heldOutCount }, (_, at) => entry(at)),
  });
};

const CEILINGS = [1, 3.33, 10, 47.123457, 250, 1000];

const RUN_COUNTS = [5, 6, 8, 13, 21, 34, 50];

const everyBudget = function* () {
  for (let iterations = 1; iterations <= MAX_ITERATIONS; iterations += 1) {
    for (let k = 1; k <= MAX_PER_ITERATION; k += 1) {
      for (const ceiling of CEILINGS) {
        for (const runs of RUN_COUNTS) {
          yield {
            budget: aBudget({ iterations, perIteration: k, ceiling }),
            split: splitOf(runs),
          };
        }
      }
    }
  }
};

const ceilingSplitOrRejected = (budget: SearchBudget, split: HeldOutSplit) => {
  try {
    return budget.splitCeiling(split, false);
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidSearchError);
    return null;
  }
};

describe('SearchBudget', () => {
  it(`runs its agent 1 to ${MAX_ITERATIONS} times, taking 1 to ${MAX_PER_ITERATION} candidates from each, ${SEARCH_CONCURRENCY} replay runs at once unless told`, () => {
    expect(aBudget().concurrency).toBe(SEARCH_CONCURRENCY);
    expect(aBudget().repeats).toBe(1);
    expect(aBudget({ repeats: 5 }).repeats).toBe(5);
    expect(aBudget({ concurrency: MAX_CONCURRENCY }).concurrency).toBe(
      MAX_CONCURRENCY,
    );

    for (const invalid of [
      { iterations: 0 },
      { iterations: MAX_ITERATIONS + 1 },
      { iterations: 1.5 },
      { perIteration: 0 },
      { perIteration: MAX_PER_ITERATION + 1 },
      { concurrency: MAX_CONCURRENCY + 1 },
      { repeats: 6 },
      { repeats: 1.5 },
    ]) {
      expect(() => aBudget(invalid)).toThrow(InvalidSearchError);
    }
    expect(() =>
      SearchBudget.of({
        iterations: 1,
        perIteration: 1,
        ceiling: Money.of(0, 'USD'),
      }),
    ).toThrow(InvalidMoneyError);
  });

  it('shares what its replays may spend out per run, keeping a margin of its concurrency for each replay and a tenth for its agent', () => {
    const split = splitOf(10);
    const ceilingSplit = aBudget({
      iterations: 2,
      perIteration: 2,
      ceiling: 100,
    }).splitCeiling(split, false);
    const units = 30 + 4 + 2 * 2 * (7 + 4) + 2 * (3 + 3);

    expect(ceilingSplit.agentRuns.amount).toBe(10);
    expect(ceilingSplit.agentRun.amount).toBe(5);
    expect(ceilingSplit.perRun.amount).toBeCloseTo(90 / units, 5);
    expect(ceilingSplit.seed.equals(ceilingSplit.perRun.scaled(30, 1))).toBe(
      true,
    );
    expect(
      ceilingSplit.searchReplay.equals(ceilingSplit.perRun.scaled(7, 1)),
    ).toBe(true);
    expect(
      ceilingSplit.heldOutReplay.equals(ceilingSplit.perRun.scaled(3, 1)),
    ).toBe(true);
    expect(
      ceilingSplit.heldOutReserve.equals(
        ceilingSplit.perRun.scaled(2 * (3 + 3), 1),
      ),
    ).toBe(true);
    expect(
      ceilingSplit.iteration.equals(
        ceilingSplit.perRun.scaled(2 * (7 + 4), 1).plus(ceilingSplit.agentRun),
      ),
    ).toBe(true);
  });

  it('replays as often as asked, once when nothing is, whether an agent proposes its candidates or not', () => {
    const ceiling = Money.of(10, 'USD');
    const repeatsOf = (repeats: number | null) => [
      SearchBudget.automatic({ ceiling, iterations: null, repeats }).repeats,
      SearchBudget.agentless({ ceiling, repeats }).repeats,
    ];

    expect(repeatsOf(3)).toEqual([3, 3]);
    expect(repeatsOf(null)).toEqual([1, 1]);
  });

  it('buys runs nobody judges with the agent’s tenth alone', () => {
    const ceiling = Money.of(10, 'USD');

    expect(aBudget().unjudgedShare).toBe(0.1);
    expect(
      SearchBudget.agentless({ ceiling, repeats: null }).unjudgedShare,
    ).toBe(0);
  });

  it('is sized down only from a plan larger in one count and smaller in none', () => {
    const from = (iterations: number, perIteration: number) => () =>
      SearchBudget.of({
        ceiling: Money.of(10, 'USD'),
        iterations: 2,
        perIteration: 2,
        sizedFrom: { iterations, perIteration },
      });

    expect(from(3, 2)).not.toThrow();
    expect(from(2, 3)).not.toThrow();
    for (const [iterations, perIteration] of [
      [2, 2],
      [1, 3],
      [3, 1],
    ] as const) {
      expect(from(iterations, perIteration)).toThrow(InvalidSearchError);
    }
  });

  it('keeps a wider margin the more runs it runs at once', () => {
    const split = splitOf(20);
    const narrow = aBudget({ concurrency: 1 }).splitCeiling(split, false);
    const wide = aBudget({ concurrency: 10 }).splitCeiling(split, false);

    expect(wide.perRun.amount).toBeLessThan(narrow.perRun.amount);
  });

  it('never splits more than its ceiling, margins included, over every shape of search', () => {
    let checked = 0;

    for (const { budget, split } of everyBudget()) {
      const ceilingSplit = ceilingSplitOrRejected(budget, split);

      if (!ceilingSplit) {
        continue;
      }

      const k = budget.perIteration;
      const margin = (runs: number) => Math.min(budget.concurrency, runs);
      const everything = ceilingSplit.seed
        .plus(ceilingSplit.perRun.scaled(margin(split.runs), 1))
        .plus(
          ceilingSplit.perRun.scaled(
            budget.iterations *
              k *
              (split.searched.length + margin(split.searched.length)),
            1,
          ),
        )
        .plus(ceilingSplit.heldOutReserve)
        .plus(ceilingSplit.agentRuns);

      expect(ceilingSplit.perRun.amount).toBeGreaterThanOrEqual(0.01);
      expect(
        ceilingSplit.searchReplay
          .scaled(budget.iterations * k, 1)
          .isWithin(everything),
      ).toBe(true);
      expect(everything.isWithin(budget.ceiling)).toBe(true);
      checked += 1;
    }

    expect(checked).toBeGreaterThan(1000);
  });

  it('runs every iteration it has when each replay overshoots by no more than its margin', () => {
    for (const { budget, split } of everyBudget()) {
      const ceilingSplit = ceilingSplitOrRejected(budget, split);

      if (!ceilingSplit) {
        continue;
      }

      let spent = ceilingSplit.seed.plus(
        ceilingSplit.perRun.scaled(Math.min(budget.concurrency, split.runs), 1),
      );
      let iterations = 0;

      while (budget.allowsIteration(spent, split, false)) {
        spent = spent.plus(ceilingSplit.iteration);
        iterations += 1;
      }

      expect(iterations).toBeGreaterThanOrEqual(budget.iterations);
      expect(
        spent.plus(ceilingSplit.heldOutReserve).isWithin(budget.ceiling),
      ).toBe(true);
    }
  });

  it('starts no more iterations once an agent run overspent its share', () => {
    const split = splitOf(10);
    const budget = aBudget({ iterations: 5, perIteration: 2, ceiling: 20 });
    const ceilingSplit = budget.splitCeiling(split, false);
    const overspent = ceilingSplit.seed
      .plus(ceilingSplit.iteration)
      .plus(Money.of(15, 'USD'));

    expect(budget.allowsIteration(ceilingSplit.seed, split, false)).toBe(true);
    expect(budget.allowsIteration(overspent, split, false)).toBe(false);
  });

  it('rejects a ceiling too low to give each replay run a cent', () => {
    expect(() =>
      aBudget({ iterations: 10, perIteration: 5, ceiling: 1 }).splitCeiling(
        splitOf(50),
        false,
      ),
    ).toThrow(InvalidSearchError);
  });

  it('lets every seed replay every run three times, and a calibrating one keep as much again for the replay handed the answer', () => {
    const budget = aBudget({ iterations: 2, perIteration: 2, ceiling: 20 });
    const split = splitOf(10);
    const calibrating = budget.splitCeiling(split, true);

    const plain = budget.splitCeiling(split, false);

    expect(budget.seedRepeats).toBe(3);
    expect(calibrating.seed).toEqual(calibrating.perRun.scaled(30, 1));
    expect(plain.seed).toEqual(plain.perRun.scaled(30, 1));
    expect(calibrating.oracle).toEqual(calibrating.seed);
    expect(budget.splitCeiling(split, false).oracle.amount).toBe(0);
    expect(calibrating.perRun.amount).toBeLessThan(
      budget.splitCeiling(split, false).perRun.amount,
    );
  });

  it('never splits more than its ceiling when its seed calibrates, the reserve for the answer included', () => {
    let checked = 0;

    for (const { budget, split } of everyBudget()) {
      if (!budget.affords(split, true)) {
        continue;
      }

      const ceilingSplit = budget.splitCeiling(split, true);
      const k = budget.perIteration;
      const margin = (runs: number) => Math.min(budget.concurrency, runs);
      const seeded = split.runs * budget.seedRepeats;
      const everything = ceilingSplit.seed
        .plus(ceilingSplit.perRun.scaled(margin(seeded), 1))
        .plus(ceilingSplit.oracle)
        .plus(ceilingSplit.perRun.scaled(margin(seeded), 1))
        .plus(
          ceilingSplit.perRun.scaled(
            budget.iterations *
              k *
              (split.searched.length + margin(split.searched.length)),
            1,
          ),
        )
        .plus(ceilingSplit.heldOutReserve)
        .plus(ceilingSplit.agentRuns);

      expect(everything.isWithin(budget.ceiling)).toBe(true);
      checked += 1;
    }

    expect(checked).toBeGreaterThan(1000);
  });

  it('keeps the reserve for the answer out of what its iterations may spend', () => {
    const budget = aBudget({ iterations: 1, perIteration: 1, ceiling: 10 });
    const split = splitOf(10);
    const { oracle, heldOutReserve, iteration } = budget.splitCeiling(
      split,
      true,
    );
    const spent = Money.of(
      budget.ceiling.amount -
        oracle.plus(heldOutReserve).plus(iteration).amount,
      'USD',
    );

    expect(budget.allowsIteration(spent, split, true)).toBe(true);
    expect(
      budget.allowsIteration(spent.plus(Money.of(0.01, 'USD')), split, true),
    ).toBe(false);
  });

  it('lets its seed replay spend past its share what the search can spare while one iteration still fits after it', () => {
    let checked = 0;

    for (const { budget, split } of everyBudget()) {
      for (const calibrates of [false, true]) {
        if (!budget.affords(split, calibrates)) {
          continue;
        }

        const ceilingSplit = budget.splitCeiling(split, calibrates);
        const margin = Math.min(
          budget.concurrency,
          split.runs * budget.seedRepeats,
        );
        const seeded = ceilingSplit.seedReplay.plus(
          ceilingSplit.perRun.scaled(margin, 1),
        );

        expect(ceilingSplit.seed.isWithin(ceilingSplit.seedReplay)).toBe(true);
        expect(budget.allowsIteration(seeded, split, calibrates)).toBe(true);
        expect(
          seeded
            .plus(ceilingSplit.oracle)
            .plus(ceilingSplit.heldOutReserve)
            .plus(ceilingSplit.iteration)
            .isWithin(budget.ceiling),
        ).toBe(true);
        checked += 1;
      }
    }

    expect(checked).toBeGreaterThan(2000);
  });

  it('lets a calibrating seed of 8 tasks that costs a little more than its share finish under the automatic budget', () => {
    const budget = SearchBudget.automatic({
      ceiling: Money.ceiling(10, 'USD'),
      iterations: null,
      repeats: null,
    });
    const ceilingSplit = budget.splitCeiling(splitOf(8), true);
    const needed = Money.of(8 * 3 * 0.079, 'USD');

    expect(ceilingSplit.seed.amount).toBeCloseTo(1.77, 2);
    expect(needed.isWithin(ceilingSplit.seed)).toBe(false);
    expect(needed.isWithin(ceilingSplit.seedReplay)).toBe(true);
  });

  it('cannot afford a calibrating seed when its ceiling only covers a plain one', () => {
    const split = splitOf(13);
    const budgetOf = (ceiling: number) =>
      aBudget({ iterations: 10, perIteration: 5, ceiling });
    const lowest = present(
      Array.from({ length: 10_000 }, (_, at) => (at + 1) / 100).find(
        (ceiling) => budgetOf(ceiling).affords(split, false),
      ),
    );

    expect(lowest).toBeGreaterThan(0.01);
    expect(budgetOf(lowest).affords(split, true)).toBe(false);
  });
});

describe('SearchBudget kept for judging (R10-21)', () => {
  const usd = (amount: number) => Money.of(amount, 'USD');
  const budget = SearchBudget.automatic({
    ceiling: usd(30),
    iterations: null,
    repeats: null,
  }).keepingForJudging(usd(12));

  it('lets runs spend the ceiling but what it keeps for judging', () => {
    expect(budget.runCeiling).toEqual(usd(18));
    expect(budget.judgingShare).toBeCloseTo(0.4, 6);
  });

  it('keeps the same share for judging at a raised ceiling', () => {
    expect(budget.withCeiling(usd(60)).judgingPart).toEqual(usd(24));
  });

  it('keeps for judging only what is within its ceiling, in its currency', () => {
    expect(() => budget.keepingForJudging(usd(31))).toThrow(
      'kept for judging must be within the ceiling',
    );
    expect(() => budget.keepingForJudging(Money.of(1, 'EUR'))).toThrow(
      'kept for judging must be within the ceiling',
    );
  });
});

describe('SearchBudget at its limits', () => {
  const usd = (amount: number) => Money.of(amount, 'USD');
  const split = splitOf(10);
  const agentless = (ceiling: number) =>
    SearchBudget.agentless({ ceiling: usd(ceiling), repeats: null });

  it('affords a search that leaves each run exactly 0.01, and none that leaves less', () => {
    const { perRun } = agentless(100).splitCeiling(split, false);
    const units = Math.round(100 / perRun.amount);

    expect(agentless(units / 100).splitCeiling(split, false).perRun).toEqual(
      usd(0.01),
    );
    expect(agentless(units / 100).affords(split, false)).toBe(true);
    expect(agentless(units / 100 - 0.01).affords(split, false)).toBe(false);
  });

  it('funds any number of runs that cost nothing', () => {
    expect(aBudget().runsFundedBy(usd(10), usd(0))).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('is the same as another only when every part is', () => {
    const parts = {
      iterations: 3,
      perIteration: 2,
      ceiling: usd(30),
      concurrency: 4,
      repeats: 2,
      agentRuns: true,
      judgingPart: usd(5),
    };

    expect(SearchBudget.of(parts).equals(SearchBudget.of(parts))).toBe(true);
    for (const other of [
      { iterations: 2 },
      { perIteration: 1 },
      { ceiling: usd(31) },
      { concurrency: 3 },
      { repeats: 1 },
      { agentRuns: false },
      { judgingPart: usd(6) },
    ]) {
      expect(
        SearchBudget.of(parts).equals(SearchBudget.of({ ...parts, ...other })),
      ).toBe(false);
    }
  });
});
