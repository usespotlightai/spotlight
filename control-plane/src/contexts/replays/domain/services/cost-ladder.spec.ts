import { aBudget, aSet, sha256 } from '@replays/domain/replays.fake-spec';
import type { ConfigPrice } from '@replays/domain/services/comparable-sample';
import {
  costLadderOf,
  fundedRungsOf,
  ladderCandidatesOf,
  ladderRungsOf,
  rungPasses,
} from '@replays/domain/services/cost-ladder';
import {
  searchBudgetOf,
  searchNeedOf,
} from '@replays/domain/services/sized-ceilings';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

// What the claude-code runners report on staging, aliases and fable included.
const CLAUDE_CODE = [
  'claude-fable-5-2',
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'claude-sonnet-4-6',
  'claude-opus-4-6',
  'claude-haiku-4-5-20251001',
  'claude-sonnet-4-5-20250929',
];

describe('the cost ladder of a station (R11-P2-75)', () => {
  it('steps down to the newest model of each cheaper price the harness runs, cheapest first', () => {
    expect(costLadderOf('opus', CLAUDE_CODE)).toEqual([
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
    ]);
    expect(costLadderOf('claude-sonnet-5-5', CLAUDE_CODE)).toEqual([
      'claude-haiku-5-5',
    ]);
  });

  it('prefers an alias over a dated snapshot of the same version', () => {
    expect(
      costLadderOf('claude-opus-4-5', [
        'claude-haiku-4-5-20251001',
        'claude-haiku-4-5',
      ]),
    ).toEqual(['claude-haiku-4-5']);
  });

  it('has no rung below the cheapest model, for an unpriced model, or where the harness reports none', () => {
    expect(costLadderOf('haiku', CLAUDE_CODE)).toEqual([]);
    expect(costLadderOf('claude-fable-5-2', CLAUDE_CODE)).toEqual([]);
    expect(costLadderOf(null, CLAUDE_CODE)).toEqual([]);
    expect(costLadderOf('opus', [])).toEqual([]);
  });

  it('funds the rungs nearest the live model when the plan holds fewer than the ladder', () => {
    const ladder = ['claude-haiku-5-5', 'claude-sonnet-5-5'];

    expect(fundedRungsOf(ladder, 2)).toEqual(ladder);
    expect(fundedRungsOf(ladder, 1)).toEqual(['claude-sonnet-5-5']);
    expect(ladderCandidatesOf(ladder)).toBe(2);
    expect(
      ladderCandidatesOf(Array.from({ length: 9 }, (_, at) => `m${at}`)),
    ).toBe(5);
  });
});

describe('whether a rung passes', () => {
  const threshold = ReplayThreshold.of({
    maxRegressions: 0,
    ceiling: 10,
    currency: 'USD',
    minGain: 0.05,
    ceilingSized: false,
  });

  it('passes once it cut the pattern within the regression limit', () => {
    expect(rungPasses({ cut: true, regressions: 0, threshold })).toBe(true);
    expect(rungPasses({ cut: true, regressions: 1, threshold })).toBe(false);
    expect(rungPasses({ cut: false, regressions: 0, threshold })).toBe(false);
    expect(rungPasses({ cut: true, regressions: null, threshold })).toBe(false);
    expect(rungPasses({ cut: true, regressions: 3, threshold: null })).toBe(
      true,
    );
  });
});

describe('how each rung went', () => {
  const ladder = ['haiku', 'sonnet', 'sonnet-big'];

  it('names a rung passed, failed, replaying or not proposed yet', () => {
    expect(
      ladderRungsOf(ladder, [
        { improved: false, ended: true },
        { improved: null, ended: false },
      ]).map((each) => each.state),
    ).toEqual(['failed', 'replaying', 'unproposed']);
  });

  it('skips every rung dearer than the one that passed', () => {
    expect(
      ladderRungsOf(ladder, [
        { improved: true, ended: true },
        { improved: false, ended: true },
      ]).map((each) => each.state),
    ).toEqual(['passed', 'skipped', 'skipped']);
  });
});

describe('the budget of a search down the cost ladder', () => {
  const split = HeldOutSplit.drawn({
    searchId: SearchId.of('search_1'),
    entries: aSet(20).entries,
    hash: sha256,
  });
  const usd = (amount: number) => Money.of(amount, 'USD');
  const price: ConfigPrice = {
    kind: 'priced',
    perRun: usd(0.5),
    p90: usd(0.75),
    from: 'replay',
    judging: usd(0.2),
  };
  const ladder = ['claude-haiku-5-5', 'claude-sonnet-5-5'];
  const asked = SearchBudget.automatic({
    ceiling: aBudget({ ceiling: 10 }).ceiling,
    iterations: 1,
    repeats: null,
    perIteration: ladderCandidatesOf(ladder),
  });
  const input = (claimMarks: number, left: number) => ({
    budget: asked,
    split,
    calibrates: false,
    price,
    calibrationTasks: null,
    patternTasks: 0,
    claimMarks,
    month: { ceiling: usd(1_000), left: usd(left) },
  });
  const needOf = (perIteration: number, claimMarks: number) =>
    searchNeedOf({
      ...input(claimMarks, 0),
      budget: asked.withPerIteration(perIteration),
    });

  it('plans one iteration with a candidate per rung, judging and marking every run', () => {
    const sized = searchBudgetOf({ ceilingSized: true }, input(1, 1_000));

    expect(sized.kind).toBe('fits');
    expect(sized.budget.iterations).toBe(1);
    expect(sized.budget.perIteration).toBe(2);
    expect(needOf(2, 1)?.amount).toBeGreaterThan(needOf(2, 0)?.amount ?? 0);
  });

  it('shrinks to the rung nearest the live model when the month holds one candidate, and refuses when it holds none', () => {
    const one = needOf(1, 1);
    const sized = searchBudgetOf(
      { ceilingSized: true },
      input(1, Math.ceil(one?.amount ?? 0)),
    );

    expect(sized.kind).toBe('fits');
    expect(fundedRungsOf(ladder, sized.budget.perIteration)).toEqual([
      'claude-sonnet-5-5',
    ]);
    expect(searchBudgetOf({ ceilingSized: true }, input(1, 1)).kind).toBe(
      'over-month',
    );
  });
});
