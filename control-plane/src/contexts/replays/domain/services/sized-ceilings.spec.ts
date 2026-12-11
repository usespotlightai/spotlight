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
  checkThresholdOf,
  searchBudgetOf,
  searchNeedOf,
} from '@replays/domain/services/sized-ceilings';
import type { CanaryMonth } from '@replays/domain/value-objects/canary-month';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money, wholeCeilingOf } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { withRunHeadroom } from '@replays/domain/value-objects/run-headroom';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const SPLIT = HeldOutSplit.drawn({
  searchId: SearchId.of('search_1'),
  entries: aSet(20).entries,
  hash: sha256,
});

const usd = (amount: number) => Money.of(amount, 'USD');

const priced = (perRun: number, judging: number | null): ConfigPrice => ({
  kind: 'priced',
  perRun: usd(perRun),
  p90: usd(perRun * 1.5),
  from: 'replay',
  judging: judging === null ? null : usd(judging),
});

const ASKED = aBudget({ ceiling: 10 });

const policyOf = (
  ceilingSized: boolean,
  month = usd(150),
  canaryMonth: CanaryMonth = { kind: 'written', ceiling: month },
) => ({
  ceilingSized,
  monthlyCeiling: month,
  canaryMonth,
  currency: 'USD',
});

const thresholdOf = (ceilingSized: boolean) =>
  ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized,
  });

const need = (price: ConfigPrice | null, calibrates = false) =>
  searchNeedOf({
    budget: ASKED,
    split: SPLIT,
    calibrates,
    price,
    calibrationTasks: null,
    patternTasks: 0,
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
      provesOnCanary: false,
    });

    expect(
      searchShortfall({
        budget: sized,
        split: SPLIT,
        calibrates: true,
        price,
        calibrationTasks: 10,
        patternTasks: 0,
      }),
    ).toBeNull();
  });
});

describe('the budget of a search whose line leaves its ceiling out (R11 F1)', () => {
  const sized = (
    price: ConfigPrice | null,
    month = usd(150),
    ceilingSized = true,
  ) =>
    searchBudgetOf(policyOf(ceilingSized, month), {
      budget: ASKED,
      split: SPLIT,
      calibrates: false,
      price,
      calibrationTasks: null,
      patternTasks: 0,
      provesOnCanary: false,
    }).ceiling;

  it('keeps a ceiling the line writes', () => {
    expect(sized(priced(2, 0.5), usd(150), false)).toEqual(usd(10));
  });

  it('takes its plan’s need, rounded up to a whole amount', () => {
    const planned = need(priced(0.1, 0.05));

    expect(sized(priced(0.1, 0.05))).toEqual(wholeCeilingOf(planned ?? usd(0)));
  });

  it('takes no more than one search may take of the month', () => {
    expect(sized(priced(2, 0.5), usd(40))).toEqual(usd(40));
  });

  it('keeps the ceiling it was asked with until a run is priced', () => {
    expect(sized(null)).toEqual(usd(10));
  });

  const aimedAtCanary = (canaryMonth: CanaryMonth) =>
    searchBudgetOf(policyOf(true, usd(150), canaryMonth), {
      budget: ASKED,
      split: SPLIT,
      calibrates: false,
      price: priced(2, 0.5),
      calibrationTasks: null,
      patternTasks: 0,
      provesOnCanary: true,
    }).ceiling;

  it('sizes a canary-aimed search within a left-out canary month up to the search month, and a written one exactly (R11 F19)', () => {
    const need = wholeCeilingOf(
      searchNeedOf({
        budget: ASKED,
        split: SPLIT,
        calibrates: false,
        price: priced(2, 0.5),
        calibrationTasks: null,
        patternTasks: 0,
      }) ?? usd(0),
    );

    expect(need.amount).toBeGreaterThan(40);
    expect(aimedAtCanary({ kind: 'sized' })).toEqual(
      need.isWithin(usd(150)) ? need : usd(150),
    );
    expect(aimedAtCanary({ kind: 'written', ceiling: usd(40) })).toEqual(
      usd(40),
    );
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
  it('sizes a calibration from its runs at the p90 price and judging each twice', () => {
    const price = priced(0.2, 0.1);

    expect(calibrationCeilingOf(thresholdOf(true), price, 10)).toEqual(
      wholeCeilingOf(
        calibrationStartNeed({ p90: usd(0.3), judging: usd(0.1) }, 10),
      ),
    );
    expect(calibrationCeilingOf(thresholdOf(true), null, 10)).toEqual(usd(10));
    expect(calibrationCeilingOf(thresholdOf(false), price, 10)).toEqual(
      usd(10),
    );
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

  it('keeps the ceiling a line writes, and the one it checks before sizing until a run is priced', () => {
    expect(checkCeiling(thresholdOf(false), priced(0.25, 0.1), 30)).toEqual(
      usd(10),
    );
    expect(checkCeiling(thresholdOf(true), { kind: 'unpriced' }, 30)).toEqual(
      usd(10),
    );
    expect(checkCeiling(thresholdOf(true), priced(0.25, 0.1), 0)).toEqual(
      usd(10),
    );
  });
});
