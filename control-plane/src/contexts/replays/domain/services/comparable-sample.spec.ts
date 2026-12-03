import {
  aBudget,
  aSet,
  replayedAs,
  replayFor,
  sha256,
} from '@replays/domain/replays.fake-spec';
import {
  comparableShortfall,
  observedCostPerRun,
} from '@replays/domain/services/comparable-sample';
import {
  FEWEST_SEARCHED_TASKS,
  HeldOutSplit,
} from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const SET = aSet(20);

const SPLIT = HeldOutSplit.drawn({
  searchId: SearchId.of('search_1'),
  entries: SET.entries,
  hash: sha256,
});

const usd = (amount: number) => Money.of(amount, 'USD');

describe('observedCostPerRun', () => {
  it('averages what each replayed run of the live config cost, in the ceiling’s currency', () => {
    const live = replayedAs(
      replayFor(SET, 'replay_live', 'candidate_live', null, true),
      () => 'completed',
      0.3,
    );

    expect(observedCostPerRun([live], 'USD')?.amount).toBeCloseTo(0.3);
    expect(observedCostPerRun([live], 'EUR')).toBeNull();
    expect(observedCostPerRun([], 'USD')).toBeNull();
  });
});

describe('comparableShortfall', () => {
  it('says nothing when the seed’s share and the ceiling afford enough paired tasks', () => {
    expect(
      comparableShortfall(aBudget({ ceiling: 100 }), SPLIT, false, usd(0.3)),
    ).toBeNull();
    expect(
      comparableShortfall(aBudget({ ceiling: 1 }), SPLIT, false, null),
    ).toBeNull();
  });

  it('names the ceiling a minimal comparison needs when the live config costs too much a run', () => {
    const budget = aBudget({ ceiling: 10, iterations: 1 });
    const shortfall = comparableShortfall(budget, SPLIT, false, usd(3));
    const seedShare = budget.splitCeiling(SPLIT, false).seedReplay.amount;

    expect(shortfall).toMatchObject({
      perRun: usd(3),
      ceiling: Money.ceiling(10, 'USD'),
      tasks: FEWEST_SEARCHED_TASKS,
    });
    expect(shortfall?.needed.amount).toBeGreaterThanOrEqual(
      Math.max(
        3 * FEWEST_SEARCHED_TASKS * 2,
        (10 * 3 * FEWEST_SEARCHED_TASKS) / seedShare,
      ) - 0.01,
    );
  });
});
