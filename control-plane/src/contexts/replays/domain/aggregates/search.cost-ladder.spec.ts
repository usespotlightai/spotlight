import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import {
  aBudget,
  AGENT,
  aSet,
  BY,
  candidateOf,
  later,
  NOW,
  SEARCH_ID,
  searchRunIds,
  sha256,
} from '@replays/domain/replays.fake-spec';
import { regressionsOf } from '@replays/domain/services/search-regressions';
import type { SearchScores } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';
import { describe, expect, it } from 'vitest';

const SEED = ReplayId.of('replay_seed');
const AGENT_RUN = RunId.of('search_run_1');
const HAIKU = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-5';

const set = aSet(10);

const aim = PatternAim.of({
  code: '{"detector":"cost-outlier"}',
  shows: 'Runs cost more than they used to',
  gate: 'yes',
  tasks: set.entries.slice(0, 3).map((each) => each.taskId),
  runs: [],
  lowersCost: true,
}).steppingDown([HAIKU, SONNET]);

let runIds = searchRunIds();

const started = (
  perIteration = 2,
  keep: readonly SearchableField[] = [],
): Search => {
  runIds = searchRunIds();
  const search = Search.start({
    id: SEARCH_ID,
    calibrates: false,
    set: set.snapshot,
    agent: AGENT,
    budget: aBudget({ iterations: 1, perIteration }),
    objective: 'pattern',
    keep,
    aim,
    split: HeldOutSplit.drawn({
      searchId: SEARCH_ID,
      entries: set.entries,
      hash: sha256,
    }),
    seed: { candidate: candidateOf('live').asSeed, replayId: SEED },
    trigger: 'request',
    requests: [],
    asks: [
      SearchAsk.of({
        id: CandidateId.of('ask_cost'),
        name: CandidateName.searched('cheaper-model'),
        hypothesis: Hypothesis.of('Runs cost more than they used to.'),
        requestedBy: null,
        from: 1,
      }),
    ],
    at: NOW,
    by: BY,
  })
    .recordReplayEndState(
      SEED,
      'finished',
      { spent: Money.of(5, 'USD'), unpriced: 0 },
      NOW,
      runIds,
      true,
    )
    .reproduced(
      { tasks: 3, shown: 4, scored: 6, otherShown: 1, otherScored: 14 },
      later(1),
      runIds,
    );

  search.pullEvents();

  return search;
};

const rung = (model: string) => ({
  candidateId: CandidateId.of(`candidate_${model}`),
  name: CandidateName.searched(model),
  replayId: ReplayId.of(`replay_${model}`),
});

const plannedOf = (search: Search): readonly string[] =>
  search
    .pullEvents()
    .flatMap((each) =>
      each instanceof SearchReplaysPlanned
        ? each.replayIds.map((id) => id.value)
        : [],
    );

const proposedBoth = (): Search =>
  started()
    .acceptProposal(AGENT_RUN, rung(HAIKU), null)
    .acceptProposal(AGENT_RUN, rung(SONNET), null);

const ended = (search: Search, model: string, passed: boolean): Search =>
  search.recordReplayEndState(
    ReplayId.of(`replay_${model}`),
    'finished',
    { spent: Money.of(2, 'USD'), unpriced: 0 },
    later(1),
    runIds,
    passed,
  );

describe('a search down the cost ladder (R11-P2-75)', () => {
  it('replays one rung at a time, cheapest first', () => {
    const search = proposedBoth();

    expect(plannedOf(search)).toEqual([`replay_${HAIKU}`]);
    expect(search.nextRung).toBeNull();
    expect(search.ladderRungs.map((each) => each.state)).toEqual([
      'replaying',
      'replaying',
    ]);
  });

  it('asks each proposal for the next rung', () => {
    const search = started();

    expect(search.nextRung).toBe(HAIKU);
    expect(search.acceptProposal(AGENT_RUN, rung(HAIKU), null).nextRung).toBe(
      SONNET,
    );
  });

  it('tries the next rung once the cheaper one fails the regression limit, and picks that one when it passes', () => {
    const both = proposedBoth();

    both.pullEvents();
    expect(plannedOf(ended(both, HAIKU, false))).toEqual([`replay_${SONNET}`]);

    const passed = ended(ended(proposedBoth(), HAIKU, false), SONNET, true);

    expect(passed.ladderRungs).toEqual([
      { model: HAIKU, state: 'failed' },
      { model: SONNET, state: 'passed' },
    ]);
  });

  it('stops early: once a rung passes, the dearer rungs go untried at no cost', () => {
    const search = ended(proposedBoth(), HAIKU, true);
    const events = plannedOf(search);

    expect(events).toEqual([`replay_${HAIKU}`]);
    expect(search.unendedReplays).toEqual([]);
    expect(search.ladderRungs).toEqual([
      { model: HAIKU, state: 'passed' },
      { model: SONNET, state: 'skipped' },
    ]);
    expect(
      search.proposals.find((each) => each.replay.is(rung(SONNET).replayId))
        ?.replay.spent,
    ).toEqual(Money.none('USD'));
  });

  it('leaves a rung proposed after one passed untried', () => {
    const search = ended(
      started().acceptProposal(AGENT_RUN, rung(HAIKU), null),
      HAIKU,
      true,
    );

    search.pullEvents();

    const later = search.acceptProposal(AGENT_RUN, rung(SONNET), null);

    expect(plannedOf(later)).toEqual([]);
    expect(later.unendedReplays).toEqual([]);
  });

  it('holds out only the rung that passed, so a rung over the regression limit spends nothing more and leaves the gate its whole alpha', () => {
    const search = ended(
      ended(
        proposedBoth()
          .recordRunEnd(
            AGENT_RUN,
            { failed: false, started: true },
            later(1),
            runIds,
          )
          .recordAgentSpend(AGENT_RUN, ModelSpent.of([], 0), later(1), runIds),
        HAIKU,
        false,
      ),
      SONNET,
      true,
    );
    const scored = (candidateId: CandidateId) =>
      partial<SearchScores['candidates'][number]>({
        candidateId,
        costPerRun: 1,
      });
    const cut = { tasks: 3, seedRecurs: 3, candidateRecurs: 0 };
    const held = search.heldOutFrom(
      partial<SearchScores>({
        seed: partial<SearchScores['seed']>({
          candidateId: search.seed.candidateId,
          replayId: SEED,
        }),
        candidates: [
          scored(rung(HAIKU).candidateId),
          scored(rung(SONNET).candidateId),
        ],
      }),
      () => ReplayId.of('held_out_1'),
      later(2),
      new Map([
        [rung(HAIKU).candidateId.value, cut],
        [rung(SONNET).candidateId.value, cut],
      ]),
    );

    expect(held.heldOut.map((each) => each.candidateId)).toEqual([
      rung(SONNET).candidateId,
    ]);
  });

  it('keeps the rungs its plan funds, nearest the live model', () => {
    expect(started(1).aim?.ladder).toEqual([SONNET]);
  });

  it('passes a rung that cut the pattern only within the regression limit, as fd61b050’s haiku did not', () => {
    const search = proposedBoth();
    const threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
      ceilingSized: false,
    });
    const regressed = (searched: number) => (): SearchScores =>
      partial<SearchScores>({
        candidates: [
          partial<SearchScores['candidates'][number]>({
            candidateId: rung(HAIKU).candidateId,
            regressions: regressionsOf(searched, null),
          }),
        ],
      });
    const replayId = rung(HAIKU).replayId;

    expect(
      search.improvedBy(replayId, {
        cut: true,
        scores: regressed(2),
        threshold,
      }),
    ).toBe(false);
    expect(
      search.improvedBy(replayId, {
        cut: true,
        scores: regressed(0),
        threshold,
      }),
    ).toBe(true);
    expect(
      search.improvedBy(replayId, {
        cut: false,
        scores: regressed(0),
        threshold,
      }),
    ).toBe(false);
  });

  it('never runs against a model the search keeps', () => {
    expect(() => started(2, ['model'])).toThrow(
      'steps down to cheaper models only when it may change the model',
    );
    expect(started(2, ['effort']).keep).toEqual(['effort']);
  });
});
