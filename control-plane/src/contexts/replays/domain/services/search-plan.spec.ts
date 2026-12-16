import { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  AGENT,
  aSearch,
  aSet,
  BY,
  candidateOf,
  NOW,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import {
  searchPatternStandingOf,
  searchPlanOf,
} from '@replays/domain/services/search-plan';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { TWO_CLAIM_MARKS } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const set = aSet(10);

const aim = PatternAim.of({
  code: '{"mode":"retry-loop","loop":"[\\"Bash\\",\\"npm test\\"]","k":3}',
  shows: 'The run retries npm test three times in a row',
  gate: 'yes',
  tasks: set.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
});

const patternSearch = (budget = aBudget(), pattern = aim): Search =>
  Search.start({
    id: SEARCH_ID,
    calibrates: false,
    set: set.snapshot,
    agent: AGENT,
    budget,
    objective: 'pattern',
    aim: pattern,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: pattern.splitOf(set.entries),
      hash: sha256,
    }),
    seed: {
      candidate: candidateOf('live').asSeed,
      replayId: ReplayId.of('replay_seed'),
    },
    trigger: 'request',
    requests: [],
    asks: [
      SearchAsk.of({
        id: CandidateId.of('ask_pattern'),
        name: CandidateName.searched('pattern-a'),
        hypothesis: Hypothesis.of(
          'The runs retry npm test without reading it.',
        ),
        requestedBy: null,
        from: 1,
      }),
    ],
    at: NOW,
    by: BY,
  });

describe('searchPlanOf (R7-5)', () => {
  it('splits a pattern search’s tasks into the pattern’s own and the other ones, and counts the runs its repeats and candidates take', () => {
    const search = patternSearch(
      SearchBudget.of({
        iterations: 2,
        perIteration: 2,
        repeats: 2,
        ceiling: Money.of(50, 'USD'),
      }),
    );
    const plan = searchPlanOf(search, null);
    const { searched, heldOut } = search.split;

    expect(plan).toMatchObject({
      patternTasks: 3,
      otherTasks: 7,
      heldOutTasks: heldOut.length,
      repeats: 2,
      seedRepeats: 3,
      candidates: 4,
      runs: 10 * 3 + 4 * searched.length * 2 + 2 * heldOut.length * 2,
    });
    expect(plan.ceiling.amount).toBe(50);
  });

  it('counts one iteration and none of the pattern’s tasks for a search that proposes for a canary, whose candidates replay only the other tasks', () => {
    const budget = SearchBudget.of({
      iterations: 3,
      perIteration: 2,
      repeats: 1,
      ceiling: Money.of(50, 'USD'),
    });
    const search = patternSearch(budget, aim.forCanary());
    const plan = searchPlanOf(search, null);
    const { searched, heldOut } = search.split;

    expect(searched.length + heldOut.length).toBe(7);
    expect(plan).toMatchObject({
      patternTasks: 0,
      otherTasks: 7,
      candidates: 2,
      runs: 7 * 3 + 2 * searched.length + 2 * heldOut.length,
    });
  });

  it('judges every run of a search that marks its pattern’s claim twice: the run once and the claim once, and none more for a canary (R11-P1-78)', () => {
    const claimed = PatternAim.of({
      code: '{"mode":"retry-loop","loop":"[\\"Bash\\",\\"npm test\\"]","k":3}',
      shows: 'The run retries npm test three times in a row',
      gate: 'yes',
      tasks: set.entries.slice(0, 3).map((each) => each.taskId),
      runs: [],
      claim: 'The run reads why npm test failed before it runs it again.',
    });
    const budget = SearchBudget.of({
      iterations: 1,
      perIteration: 1,
      repeats: 1,
      ceiling: Money.of(1_000, 'USD'),
    });
    const session = Money.of(0.3, 'USD');
    const plain = searchPlanOf(patternSearch(budget), session, null);
    const marked = searchPlanOf(patternSearch(budget, claimed), session, null);

    expect(claimed.claimMarksPerRun).toBe(1);
    expect(claimed.forCanary().claimMarksPerRun).toBe(0);
    expect(aim.claimMarksPerRun).toBe(0);
    expect(marked.judging?.amount).toBeCloseTo(
      (plain.judging?.amount ?? 0) * 2,
      2,
    );
  });

  it('keeps planning three sessions a run for a search that asked two marks of its claim before R11-P1-78', () => {
    const claimed = PatternAim.of({
      code: '{"mode":"retry-loop","loop":"[\\"Bash\\",\\"npm test\\"]","k":3}',
      shows: 'The run retries npm test three times in a row',
      gate: 'yes',
      tasks: set.entries.slice(0, 3).map((each) => each.taskId),
      runs: [],
      claim: 'The run reads why npm test failed before it runs it again.',
      claimMarks: TWO_CLAIM_MARKS,
    });
    const budget = SearchBudget.of({
      iterations: 1,
      perIteration: 1,
      repeats: 1,
      ceiling: Money.of(1_000, 'USD'),
    });
    const session = Money.of(0.3, 'USD');
    const plain = searchPlanOf(patternSearch(budget), session, null);
    const marked = searchPlanOf(patternSearch(budget, claimed), session, null);

    expect(claimed.claimMarksPerRun).toBe(2);
    expect(marked.judging?.amount).toBeCloseTo(
      (plain.judging?.amount ?? 0) * 3,
      2,
    );
  });

  it('never expects more than the ceiling', () => {
    const plan = searchPlanOf(aSearch(), null);

    expect(plan.patternTasks).toBe(0);
    expect(plan.expected.isWithin(plan.ceiling)).toBe(true);
  });
});

describe('searchPlanOf judging (R10-13)', () => {
  const calibrating = (ceiling: number): Search =>
    aSearch({
      calibrates: true,
      budget: SearchBudget.of({
        iterations: 1,
        perIteration: 1,
        ceiling: Money.of(ceiling, 'USD'),
      }),
    });

  it('judges every planned run once, the calibrating seed’s runs twice, and each original’s own work once (R11-P3-18)', () => {
    const search = calibrating(1000);
    const plan = searchPlanOf(search, Money.of(0.25, 'USD'));
    const seedRuns = 10 * 3;

    expect(plan.judging?.amount).toBeCloseTo(
      0.25 * (plan.runs + seedRuns + 10),
      6,
    );
  });

  it('prices no judging until the station’s judge is priced', () => {
    expect(searchPlanOf(calibrating(1000), null).judging).toBeNull();
  });
});

describe('searchPlanOf run price (R10-24)', () => {
  const usd = (amount: number) => Money.of(amount, 'USD');
  const search = (): Search =>
    aSearch({
      budget: SearchBudget.of({
        iterations: 1,
        perIteration: 1,
        ceiling: Money.of(1000, 'USD'),
      }),
    });

  it('prices runs by the live config’s observed price until the seed measures one, and judging follows', () => {
    const plan = searchPlanOf(search(), usd(0.1), usd(0.28));

    expect(plan.expected.amount).toBeCloseTo(0.28 * plan.runs, 6);
    expect(plan.judging?.amount).toBeCloseTo(0.1 * plan.runs, 6);
  });

  it('prices runs by what the seed measured once it has', () => {
    const measured = search().recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: usd(3), unpriced: 0, measured: 10 },
      NOW,
      searchRunIds(),
      true,
    );

    expect(searchPlanOf(measured, null, usd(0.28)).expected.amount).toBeCloseTo(
      0.3 * searchPlanOf(measured, null).runs,
      6,
    );
  });

  it('falls back to the ceiling’s split without an observed price in the ceiling’s currency', () => {
    const unpriced = search();

    expect(
      searchPlanOf(unpriced, null, Money.of(0.28, 'EUR')).expected,
    ).toEqual(searchPlanOf(unpriced, null).expected);
    expect(
      searchPlanOf(unpriced, null).expected.amount /
        searchPlanOf(unpriced, null).runs,
    ).toBeCloseTo(unpriced.perRunCost.amount, 6);
  });
});

describe('searchPlanOf within the ceiling (R10-21)', () => {
  it('plans runs within the ceiling but what it keeps for judging, and both together within the ceiling', () => {
    const search = aSearch({
      calibrates: true,
      budget: SearchBudget.of({
        iterations: 1,
        perIteration: 1,
        ceiling: Money.of(30, 'USD'),
        judgingPart: Money.of(12, 'USD'),
      }),
    });
    const plan = searchPlanOf(search, Money.of(0.25, 'USD'));

    expect(plan.ceiling).toEqual(Money.of(30, 'USD'));
    expect(plan.expected.isWithin(Money.of(18, 'USD'))).toBe(true);
    expect(
      plan.expected.plus(present(plan.judging)).isWithin(plan.ceiling),
    ).toBe(true);
  });

  it('plans runs by the observed price within what the ceiling leaves them beside judging', () => {
    const search = aSearch({
      budget: SearchBudget.of({
        iterations: 1,
        perIteration: 1,
        ceiling: Money.of(30, 'USD'),
        judgingPart: Money.of(12, 'USD'),
      }),
    });
    const plan = searchPlanOf(
      search,
      Money.of(0.25, 'USD'),
      Money.of(0.28, 'USD'),
    );

    expect(plan.expected.amount).toBeCloseTo(Math.min(0.28 * plan.runs, 18), 6);
    expect(
      plan.expected.plus(present(plan.judging)).isWithin(plan.ceiling),
    ).toBe(true);
  });
});

describe('searchPatternStandingOf', () => {
  it('reads how a pattern search proves a fix, and its seed’s reproduction once known', () => {
    const search = patternSearch();

    expect(searchPatternStandingOf(search)).toEqual({
      proof: 'replay',
      reproduction: null,
      failureKind: null,
    });
    expect(searchPatternStandingOf(aSearch())).toBeNull();
  });
});
