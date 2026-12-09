import { aBudget, aSet, sha256 } from '@replays/domain/replays.fake-spec';
import {
  type ConfigPrice,
  calibrationStartNeed,
  plannedSearchRuns,
  searchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  searchNeedOf,
  sizedCalibrationCeiling,
  sizedCheckCeiling,
  sizedSearchBudget,
  wholeCeilingOf,
} from '@replays/domain/services/sized-ceilings';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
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
  it('prices every planned run with the agent’s share beside them, and judging each once', () => {
    const runs = plannedSearchRuns(ASKED, SPLIT);
    const replays = usd(0.1).scaledUp(runs, 1).scaledUp(10, 9);

    expect(need(priced(0.1, 0.05))).toEqual(
      replays.plus(usd(0.05 * runs)).roundedUpToCent(),
    );
  });

  it('judges a calibrating seed’s runs twice', () => {
    const once = need(priced(0.1, 0.05));
    const twice = need(priced(0.1, 0.05), true);

    expect(twice?.amount).toBeCloseTo(
      (once?.amount ?? 0) + 0.05 * SPLIT.runs * ASKED.seedRepeats,
      2,
    );
  });

  it('is unknown until a run of the live config is priced', () => {
    expect(need(null)).toBeNull();
    expect(need({ kind: 'unpriced' })).toBeNull();
  });

  it('leaves a search sized to it short of nothing it needs before it picks', () => {
    const price = priced(0.3, 0.1);
    const sized = sizedSearchBudget({
      budget: ASKED,
      split: SPLIT,
      calibrates: true,
      price,
      calibrationTasks: 10,
      patternTasks: 0,
      month: usd(150),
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
  const sized = (price: ConfigPrice | null, month = usd(150)) =>
    sizedSearchBudget({
      budget: ASKED,
      split: SPLIT,
      calibrates: false,
      price,
      calibrationTasks: null,
      patternTasks: 0,
      month,
    }).ceiling;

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
});

describe('the ceiling of a calibration or check whose line leaves the replay_check ceiling out (R11 F1)', () => {
  it('sizes a calibration from its runs at the p90 price and judging each twice', () => {
    const price = priced(0.2, 0.1);

    expect(sizedCalibrationCeiling(usd(10), price, 10)).toEqual(
      wholeCeilingOf(
        calibrationStartNeed({ p90: usd(0.3), judging: usd(0.1) }, 10),
      ),
    );
    expect(sizedCalibrationCeiling(usd(10), null, 10)).toEqual(usd(10));
  });

  it('sizes a check from every task it replays with room for dearer runs, and judging them', () => {
    // 30 tasks × (1 + 3) runs × $0.25 × 3/2, and 120 sessions × $0.10
    expect(
      sizedCheckCeiling({
        ceiling: usd(10),
        price: priced(0.25, 0.1),
        tasks: 30,
        repeats: 1,
        baselineRepeats: 3,
      }),
    ).toEqual(usd(57));
  });

  it('never sizes a check below its tasks with room for dearer runs', () => {
    // 2 tasks × 4 runs plan $2.80; with room for dearer runs they need $3.80.
    expect(
      sizedCheckCeiling({
        ceiling: usd(10),
        price: priced(0.25, 0.1),
        tasks: 2,
        repeats: 1,
        baselineRepeats: 3,
      }),
    ).toEqual(usd(4));
    expect(
      sizedCheckCeiling({
        ceiling: usd(10),
        price: { kind: 'unpriced' },
        tasks: 30,
        repeats: 1,
        baselineRepeats: 3,
      }),
    ).toEqual(usd(10));
  });
});
