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
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { describe, expect, it } from 'vitest';

const set = aSet(10);

const aim = PatternAim.of({
  code: '{"mode":"retry-loop","loop":"[\\"Bash\\",\\"npm test\\"]","k":3}',
  shows: 'The run retries npm test three times in a row',
  gate: 'yes',
  tasks: set.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
});

const patternSearch = (budget = aBudget()): Search =>
  Search.start({
    id: SEARCH_ID,
    calibrates: false,
    set: set.snapshot,
    agent: AGENT,
    budget,
    objective: 'pattern',
    aim,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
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
    const plan = searchPlanOf(search);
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

  it('never expects more than the ceiling', () => {
    const plan = searchPlanOf(aSearch());

    expect(plan.patternTasks).toBe(0);
    expect(plan.expected.isWithin(plan.ceiling)).toBe(true);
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
