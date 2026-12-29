import { aBudget, aSet, sha256 } from '@replays/domain/replays.fake-spec';
import {
  type ConfigPrice,
  calibrationStartNeed,
  plannedSearchRuns,
  searchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  calibrationCeilingOf,
  canaryMonthCeilingOf,
  calibrationMonthShareOf,
  calibrationOverMonthOf,
  calibrationShareCeilingOf,
  checkThresholdOf,
  searchBudgetOf,
  searchNeedOf,
} from '@replays/domain/services/sized-ceilings';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { withRunHeadroom } from '@replays/domain/value-objects/run-headroom';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const SPLIT = HeldOutSplit.drawn({
  searchId: SearchId.of('search_1'),
  entries: aSet(20).entries,
  hash: sha256,
});

const usd = (amount: number) => Money.of(amount, 'USD');

const priced = (
  perRun: number,
  judging: number | null,
  p90 = perRun * 1.5,
): ConfigPrice => ({
  kind: 'priced',
  perRun: usd(perRun),
  p90: usd(p90),
  from: 'replay',
  judging: judging === null ? null : usd(judging),
});

const ASKED = aBudget({ ceiling: 10 });

const policyOf = (ceilingSized: boolean) => ({ ceilingSized });

const thresholdOf = (ceilingSized: boolean) =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized,
  });

const need = (price: ConfigPrice | null, calibrates = false, claimMarks = 0) =>
  searchNeedOf({
    budget: ASKED,
    split: SPLIT,
    calibrates,
    price,
    calibrationTasks: null,
    patternTasks: 0,
    claimMarks,
  });

describe('a ceiling Spotlight sizes', () => {
  it('is a whole amount, at least 1 and at most 1,000', () => {
    expect(wholeCeilingOf(usd(20.3))).toEqual(usd(21));
    expect(wholeCeilingOf(usd(21))).toEqual(usd(21));
    expect(wholeCeilingOf(usd(0.2))).toEqual(usd(1));
    expect(wholeCeilingOf(usd(4_000))).toEqual(usd(1_000));
  });
});

describe('what a search’s plan needs of its ceiling (R11 F1)', () => {
  it('prices the seed’s runs like the live config’s and its candidates’ with room for dearer runs, as readiness does, with the agent’s share beside them, and judging each once', () => {
    const runs = plannedSearchRuns(ASKED, SPLIT);
    const seedRuns = SPLIT.runs * ASKED.seedRepeats;
    const replays = usd(0.1)
      .scaledUp(seedRuns, 1)
      .plus(withRunHeadroom(usd(0.1), runs - seedRuns))
      .scaledUp(10, 9);

    expect(need(priced(0.1, 0.05))).toEqual(
      replays.plus(usd(0.05 * runs)).roundedUpToCent(),
    );
  });

  it('judges a calibrating seed’s runs twice, and each original’s own work once (R11-P3-18)', () => {
    const once = need(priced(0.1, 0.05));
    const twice = need(priced(0.1, 0.05), true);

    expect(twice?.amount).toBeCloseTo(
      (once?.amount ?? 0) +
        0.05 * SPLIT.runs * ASKED.seedRepeats +
        0.05 * SPLIT.runs,
      2,
    );
  });

  it('judges every run of a search that marks its pattern’s claim three times: once, and each of the two marks (R11-P1-78)', () => {
    const runs = plannedSearchRuns(ASKED, SPLIT);
    const once = need(priced(0.1, 0.05));
    const marked = need(priced(0.1, 0.05), false, 2);

    expect(marked?.amount).toBeCloseTo(
      (once?.amount ?? 0) + 0.05 * 2 * runs,
      2,
    );
  });

  it('pays for the runs alone while the judge has no price', () => {
    const runs = plannedSearchRuns(ASKED, SPLIT);

    expect(need(priced(0.1, 0.05))?.amount).toBeCloseTo(
      (need(priced(0.1, null))?.amount ?? 0) + 0.05 * runs,
      1,
    );
  });

  it('covers what the search needs before it can pick, where that is more than its plan', () => {
    const small = {
      budget: aBudget({ ceiling: 10, iterations: 1, perIteration: 1 }),
      split: SPLIT,
      calibrates: false,
      price: priced(0.3, 0.1),
      patternTasks: 0,
      claimMarks: 0,
    };
    const shortAt = (ceiling: Money | null) =>
      ceiling &&
      searchShortfall({
        ...small,
        calibrationTasks: 30,
        budget: small.budget.withCeiling(wholeCeilingOf(ceiling)),
      });
    const planned = searchNeedOf({ ...small, calibrationTasks: null });
    const needed = searchNeedOf({ ...small, calibrationTasks: 30 });

    expect(shortAt(planned)?.needed).toEqual(needed);
    expect(shortAt(needed)).toBeNull();
    expect(planned && needed?.isWithin(planned)).toBe(false);
  });

  it('is not short of some cents, though the share kept for judging grows with the ceiling', () => {
    const input = {
      budget: aBudget({ ceiling: 25, iterations: 1, perIteration: 2 }),
      split: HeldOutSplit.drawn({
        searchId: SearchId.of('search_1'),
        entries: aSet(12).entries,
        hash: sha256,
      }),
      calibrates: true,
      price: {
        kind: 'priced',
        perRun: usd(0.05),
        p90: usd(0.11),
        from: 'replay',
        judging: usd(0.45),
      } as const,
      calibrationTasks: 10,
      patternTasks: 0,
      claimMarks: 0,
    };
    const sized = wholeCeilingOf(present(searchNeedOf(input)));

    expect(
      searchShortfall({ ...input, budget: input.budget.withCeiling(sized) }),
    ).toBeNull();
  });

  it('is unknown until a run of the live config is priced', () => {
    expect(need(null)).toBeNull();
    expect(need({ kind: 'unpriced' })).toBeNull();
  });

  it('leaves a search sized to it short of nothing it needs before it picks', () => {
    const price = priced(0.3, 0.1);
    const sized = searchBudgetOf(policyOf(true), {
      budget: ASKED,
      split: SPLIT,
      calibrates: true,
      price,
      calibrationTasks: 10,
      patternTasks: 0,
      claimMarks: 0,
      month: { ceiling: usd(1_000), left: usd(1_000) },
    });

    expect(sized.kind).toBe('fits');
    expect(
      sized.kind === 'fits' &&
        searchShortfall({
          budget: sized.budget,
          split: SPLIT,
          calibrates: true,
          price,
          calibrationTasks: 10,
          patternTasks: 0,
          claimMarks: 0,
        }),
    ).toBeNull();
  });
});

describe('the budget of a search, against what its month has left (R11-P3-28)', () => {
  const PRICE = priced(0.5, 0.2);
  const sizing = (
    month: { ceiling: number; left: number },
    ceilingSized = true,
    price: ConfigPrice | null = PRICE,
  ) =>
    searchBudgetOf(policyOf(ceilingSized), {
      budget: ASKED,
      split: SPLIT,
      calibrates: false,
      price,
      calibrationTasks: null,
      patternTasks: 0,
      claimMarks: 0,
      month: { ceiling: usd(month.ceiling), left: usd(month.left) },
    });
  const planOf = (iterations: number, perIteration = ASKED.perIteration) =>
    ASKED.withIterations(iterations).withPerIteration(perIteration);
  const needAt = (iterations: number, perIteration = ASKED.perIteration) =>
    wholeCeilingOf(
      searchNeedOf({
        budget: planOf(iterations, perIteration),
        split: SPLIT,
        calibrates: false,
        price: PRICE,
        calibrationTasks: null,
        patternTasks: 0,
        claimMarks: 0,
      }) ?? usd(0),
    );
  const full = needAt(3);
  const oneIteration = needAt(1);
  const least = needAt(1, 1);

  it('takes its whole plan’s need when that is within half the month and what is left', () => {
    expect(sizing({ ceiling: full.amount * 2, left: full.amount * 2 })).toEqual(
      { kind: 'fits', budget: ASKED.withCeiling(full) },
    );
  });

  it('plans fewer candidates rather than more than half its month (#1354)', () => {
    const month = needAt(2).amount * 2;

    expect(full.amount).toBeGreaterThan(month / 2);
    expect(sizing({ ceiling: month, left: month })).toEqual({
      kind: 'fits',
      budget: ASKED.withIterations(2).withCeiling(needAt(2)),
    });
  });

  it('sizes down to what is left of the month, to one iteration at the least', () => {
    expect(sizing({ ceiling: 1_000, left: oneIteration.amount })).toEqual({
      kind: 'fits',
      budget: planOf(1).withCeiling(oneIteration),
    });
  });

  it('then proposes one candidate fewer at a time, down to one, as its smallest plan (R11-P3-31)', () => {
    expect(least.amount).toBeLessThan(oneIteration.amount);
    expect(sizing({ ceiling: 1_000, left: least.amount })).toEqual({
      kind: 'fits',
      budget: planOf(1, 1).withCeiling(least),
    });
  });

  it('starts its smallest plan above half the month while the month has room for it', () => {
    expect(sizing({ ceiling: least.amount, left: least.amount })).toEqual({
      kind: 'fits',
      budget: planOf(1, 1).withCeiling(least),
    });
  });

  it('past half the month, takes the largest plan what is left holds, not one candidate (R11-P3-31)', () => {
    expect(
      sizing({ ceiling: oneIteration.amount, left: oneIteration.amount }),
    ).toEqual({ kind: 'fits', budget: planOf(1).withCeiling(oneIteration) });
  });

  it('past half the month, plans one iteration even when what is left holds more (#1364)', () => {
    // Half of it holds not even one candidate, and what is left holds two iterations.
    const month = least.amount * 2 - 2;

    expect(needAt(2).amount).toBeLessThanOrEqual(month);
    expect(sizing({ ceiling: month, left: month })).toEqual({
      kind: 'fits',
      budget: planOf(1).withCeiling(oneIteration),
    });
  });

  it('refuses, naming its smallest plan, when even that does not fit what is left', () => {
    expect(sizing({ ceiling: 1_000, left: least.amount - 1 })).toEqual({
      kind: 'over-month',
      budget: planOf(1, 1).withCeiling(least),
      least,
    });
  });

  it('says no month holds a smallest plan dearer than the whole month, so no reset helps (R11-P3-31)', () => {
    expect(
      sizing({ ceiling: least.amount - 1, left: least.amount - 1 }),
    ).toEqual({
      kind: 'beyond-month',
      budget: planOf(1, 1).withCeiling(least),
      least,
    });
  });

  it('keeps a ceiling the line writes, and refuses it when the month has less left', () => {
    expect(sizing({ ceiling: 150, left: 10 }, false)).toEqual({
      kind: 'fits',
      budget: ASKED,
    });
    expect(sizing({ ceiling: 150, left: 9 }, false)).toEqual({
      kind: 'over-month',
      budget: ASKED,
      least: usd(10),
    });
    expect(sizing({ ceiling: 9, left: 9 }, false)).toEqual({
      kind: 'beyond-month',
      budget: ASKED,
      least: usd(10),
    });
  });

  it('plans fewer iterations only, never more than it was asked with', () => {
    expect(ASKED.withIterations(1).iterations).toBe(1);
    expect(() => ASKED.withIterations(ASKED.iterations + 1)).toThrow(
      'iterations',
    );
    expect(() => ASKED.withPerIteration(ASKED.perIteration + 1)).toThrow(
      'candidates per iteration',
    );
  });

  it('remembers the plan it was asked with once sized down, and only then (R11-P3-31)', () => {
    expect(ASKED.withIterations(ASKED.iterations).sizedFrom).toBeNull();
    expect(planOf(1, 1).withCeiling(usd(5)).sizedFrom).toEqual({
      iterations: ASKED.iterations,
      perIteration: ASKED.perIteration,
    });
    expect(() =>
      SearchBudget.of({
        iterations: 2,
        perIteration: 2,
        ceiling: usd(5),
        sizedFrom: { iterations: 2, perIteration: 2 },
      }),
    ).toThrow('sized down only from a larger plan');
  });

  it('keeps the ceiling it was asked with until a run is priced', () => {
    expect(sizing({ ceiling: 150, left: 150 }, true, null)).toEqual({
      kind: 'fits',
      budget: ASKED,
    });
  });
});

describe('the canary month of a line (R11 F19)', () => {
  it('is the one the line writes, or, left out, its search month', () => {
    expect(
      canaryMonthCeilingOf({ kind: 'written', ceiling: usd(30) }, usd(400)),
    ).toEqual(usd(30));
    expect(canaryMonthCeilingOf({ kind: 'sized' }, usd(400))).toEqual(usd(400));
  });
});

describe('the ceiling of a calibration or check whose line leaves the replay_check ceiling out (R11 F1)', () => {
  it('sizes a calibration from every run it plans and judging them all', () => {
    const price = priced(0.2, 0.1);
    const sized = calibrationCeilingOf(thresholdOf(true), price, 10);

    expect(sized.ceiling).toEqual(
      wholeCeilingOf(
        calibrationStartNeed(
          { perRun: usd(0.2), p90: usd(0.3), judging: usd(0.1) },
          10,
        ),
      ),
    );
    // 20 runs judged twice and 10 originals’ own work once, at 0.10 USD a session.
    expect(sized.judgingPart).toEqual(usd(5));
    expect(calibrationCeilingOf(thresholdOf(true), null, 10).ceiling).toEqual(
      usd(10),
    );
    expect(calibrationCeilingOf(thresholdOf(false), price, 10).ceiling).toEqual(
      usd(10),
    );
  });

  // r11-b Implementation’s 3d050660: sized at 9 USD for 10 tasks, it replayed all 30 twice on the new team judge and stopped at its ceiling after 33 runs (4.02 USD) and 35 judge sessions (6.75 USD), reading nothing.
  describe('a calibration of every task, as 3d050660 replayed (R11-P1-83)', () => {
    const TASKS = 30;
    // Its 33 runs: 0.122 USD a run on average, 0.196 USD the dearest but the top tenth; a session of the new judge about 0.193 USD.
    const price: ConfigPrice = {
      kind: 'priced',
      perRun: usd(0.122),
      p90: usd(0.196),
      from: 'replay',
      judging: usd(0.193),
    };

    it('covers all 60 runs and judging them all', () => {
      const { ceiling, judgingPart } = calibrationCeilingOf(
        thresholdOf(true),
        price,
        TASKS,
      );
      // 60 runs at its dearest but the top tenth; 60 runs judged twice and 30 originals’ own work once.
      const runs = 60 * 0.196;
      const judging = (60 * 2 + 30) * 0.193;

      expect(ceiling.amount).toBeGreaterThanOrEqual(runs + judging);
      expect(judgingPart.amount).toBeCloseTo(judging, 2);
      expect(ceiling.amount - judgingPart.amount).toBeGreaterThanOrEqual(runs);
      expect(ceiling).toEqual(usd(41));
    });

    it('is never sized below the plan when runs spread wider than their mean', () => {
      const spread: ConfigPrice = { ...price, perRun: usd(0.1), p90: usd(0.4) };
      const { ceiling, judgingPart } = calibrationCeilingOf(
        thresholdOf(true),
        spread,
        TASKS,
      );

      // Each run at the dearest but the top tenth, never at the mean with headroom (0.15 USD).
      expect(ceiling.amount - judgingPart.amount).toBeGreaterThanOrEqual(
        60 * 0.4,
      );
    });

    it('keeps the plan’s judging part only where a written ceiling pays for the plan', () => {
      const written = calibrationCeilingOf(thresholdOf(false), price, TASKS);

      // The line’s 10 USD cannot pay for it: judging keeps its share, and a start refuses it as too low.
      expect(written.ceiling).toEqual(usd(10));
      expect(written.judgingPart.amount).toBeLessThan(10);
    });
  });

  const checkCeiling = (
    threshold: ReplayThreshold,
    price: ConfigPrice | null,
    tasks: number,
  ) =>
    checkThresholdOf(threshold, {
      price,
      tasks,
      repeats: 1,
      baselineRepeats: 3,
    }).ceiling;

  it('sizes a check from every task it replays with room for dearer runs, and judging them', () => {
    // 30 tasks × (1 + 3) runs × $0.25 × 3/2, and 120 sessions × $0.10
    expect(checkCeiling(thresholdOf(true), priced(0.25, 0.1), 30)).toEqual(
      usd(57),
    );
    // 2 tasks × 4 runs × $0.25 × 3/2, and 8 sessions × $0.10
    expect(checkCeiling(thresholdOf(true), priced(0.25, 0.1), 2)).toEqual(
      usd(4),
    );
  });

  it('sizes it at the dearest run but the top tenth where that is dearer than the mean with room', () => {
    // 2 tasks × 4 runs × $1.00, and 8 sessions × $0.10
    expect(checkCeiling(thresholdOf(true), priced(0.25, 0.1, 1), 2)).toEqual(
      usd(9),
    );
  });

  it('keeps the ceiling a line writes, and the one it checks before sizing until a run is priced', () => {
    expect(checkCeiling(thresholdOf(false), priced(0.25, 0.1), 30)).toEqual(
      usd(10),
    );
    expect(checkCeiling(thresholdOf(true), { kind: 'unpriced' }, 30)).toEqual(
      usd(10),
    );
    expect(checkCeiling(thresholdOf(true), null, 30)).toEqual(usd(10));
    expect(checkCeiling(thresholdOf(true), priced(0.25, 0.1), 0)).toEqual(
      usd(10),
    );
  });
});

describe('judging a calibration under a sized ceiling against the line’s search month (R11-P1-83)', () => {
  it('is over the month only when Spotlight sized the ceiling and its judging is past what is left', () => {
    expect(calibrationOverMonthOf(thresholdOf(true), usd(41), usd(30))).toEqual(
      {
        needed: usd(41),
        left: usd(30),
      },
    );
    expect(
      calibrationOverMonthOf(thresholdOf(true), usd(41), usd(41)),
    ).toBeNull();
    expect(
      calibrationOverMonthOf(thresholdOf(false), usd(41), usd(30)),
    ).toBeNull();
    expect(calibrationOverMonthOf(thresholdOf(true), usd(41), null)).toBeNull();
    expect(
      calibrationOverMonthOf(thresholdOf(true), usd(41), Money.of(30, 'EUR')),
    ).toBeNull();
  });
});

// r11-a's sized month could not hold its implementation calibration's judging, so it was refused outright.
describe('what of a sized calibration the line’s month pays for now (R11)', () => {
  const judging = { planned: usd(40), expected: usd(30) };
  const month = (ceiling: number, left: number) => ({
    ceiling: usd(ceiling),
    left: usd(left),
  });

  it('pays for all of it while what is left holds its judging, or the line writes its ceiling', () => {
    expect(
      calibrationMonthShareOf(thresholdOf(true), judging, 20, month(100, 40)),
    ).toEqual({ kind: 'whole' });
    expect(
      calibrationMonthShareOf(thresholdOf(false), judging, 20, month(100, 1)),
    ).toEqual({ kind: 'whole' });
    expect(
      calibrationMonthShareOf(thresholdOf(true), null, 20, month(100, 1)),
    ).toEqual({ kind: 'whole' });
    expect(
      calibrationMonthShareOf(thresholdOf(true), judging, 20, {
        ceiling: Money.of(100, 'EUR'),
        left: Money.of(1, 'EUR'),
      }),
    ).toEqual({ kind: 'whole' });
  });

  it('starts the share of its tasks whose judging what is left holds, to wait for the month to renew for the rest', () => {
    expect(
      calibrationMonthShareOf(thresholdOf(true), judging, 20, month(100, 10)),
    ).toEqual({ kind: 'part', share: 0.25 });
  });

  it('is refused while what is left holds no task’s judging, or the whole month never holds what it expects', () => {
    expect(
      calibrationMonthShareOf(thresholdOf(true), judging, 20, month(100, 1)),
    ).toEqual({
      kind: 'over-month',
      needed: usd(40),
      left: usd(1),
      awaitsVerdicts: false,
    });
    expect(
      calibrationMonthShareOf(thresholdOf(true), judging, 20, month(25, 10)),
    ).toEqual({
      kind: 'over-month',
      needed: usd(40),
      left: usd(10),
      awaitsVerdicts: false,
    });
  });

  it('awaits verdicts when only what second judgings hold keeps it out', () => {
    const awaits = (ceiling: number, onceJudged: number) => {
      const share = calibrationMonthShareOf(thresholdOf(true), judging, 20, {
        ...month(ceiling, 1),
        onceJudged: usd(onceJudged),
      });

      return share.kind === 'over-month' && share.awaitsVerdicts;
    };

    expect(awaits(100, 10)).toBe(true);
    expect(awaits(100, 50)).toBe(true);
    expect(awaits(100, 1)).toBe(false);
    expect(awaits(25, 10)).toBe(false);
  });

  it('replays under what it spent and that share of the runs and judging left', () => {
    expect(
      calibrationShareCeilingOf(
        { total: usd(3), judging: usd(1) },
        { runs: usd(20), judging: usd(10) },
        0.25,
      ),
    ).toEqual({ ceiling: Money.ceiling(11, 'USD'), judgingPart: usd(3.5) });
  });
});
