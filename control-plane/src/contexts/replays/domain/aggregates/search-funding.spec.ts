import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchUnfundedError } from '@replays/domain/exceptions/search-unfunded.error';
import {
  aBudget,
  aSearch,
  NOW,
  later,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const SEED = ReplayId.of('replay_seed');

const RUN = RunId.of('search_run_1');

const usd = (amount: number) => Money.of(amount, 'USD');

const proposal = (name: string) => ({
  candidateId: CandidateId.of(`candidate_${name}`),
  name: CandidateName.searched(name),
  replayId: ReplayId.of(`replay_${name}`),
});

// Search d191a449: the seed stopped at its ceiling after 37 runs that cost 5.43 USD.
const afterCappedSeed = (ceiling: number, runIds = searchRunIds()): Search =>
  aSearch({
    count: 30,
    calibrates: true,
    budget: aBudget({ iterations: 3, perIteration: 2, ceiling }),
  })
    .recordReplayEndState(
      SEED,
      'ceiling-reached',
      { spent: usd(5.43), unpriced: 0, measured: 37 },
      NOW,
      runIds,
      true,
    )
    .queueRun(RUN);

describe('Search funding of candidates', () => {
  it('prices a run by what the seed spent on the runs it measured', () => {
    expect(afterCappedSeed(10).perRunCost.amount).toBeCloseTo(5.43 / 37, 5);
  });

  it('funds the first candidate with what is left rather than splitting it thinly, and refuses a second it cannot pay for to the gate’s minimum', () => {
    const search = afterCappedSeed(10).acceptProposal(
      RUN,
      proposal('runbook'),
      null,
    );
    const funded = present(search.proposals[0]?.replay.ceiling);
    const minimum = search.budget.comparisonCost(
      search.perRunCost,
      MIN_PAIRED_TASKS,
    );

    expect(minimum.isWithin(funded)).toBe(true);
    expect(search.fundedProposals(null)).toBe(0);
    expect(() =>
      search.acceptProposal(RUN, proposal('runbook-verify'), null),
    ).toThrow(SearchUnfundedError);

    const terms = present(
      search.plannedReplay(
        ReplayId.of('replay_runbook'),
        search.split.searchedRuns,
      ),
    );

    expect(terms.ceiling.equals(funded)).toBe(true);
    expect(terms.runSubset?.length).toBe(
      search.budget.runsFundedBy(funded, search.perRunCost),
    );
    expect(terms.runSubset?.length).toBeGreaterThanOrEqual(MIN_PAIRED_TASKS);
    expect(terms.runSubset?.length).toBeLessThan(
      search.split.searchedRuns.length,
    );
  });

  it('funds every candidate an iteration may propose for all searched tasks when the ceiling allows', () => {
    const search = afterCappedSeed(100)
      .acceptProposal(RUN, proposal('one'), null)
      .acceptProposal(RUN, proposal('two'), null);
    const full = search.budget.comparisonCost(
      search.perRunCost,
      search.split.searchedRuns.length,
    );

    expect(
      search.proposals.map((each) => each.replay.ceiling?.equals(full)),
    ).toEqual([true, true]);
    expect(
      search.plannedReplay(ReplayId.of('replay_two'), search.split.searchedRuns)
        ?.runSubset,
    ).toEqual(search.split.searchedRuns);
  });

  it('funds a candidate only for the searched runs a capped seed reached, leaving the rest for the next one', () => {
    const seeded = afterCappedSeed(10);
    const reached = seeded.split.searchedRuns.slice(0, 6);
    const search = seeded.acceptProposal(RUN, proposal('one'), reached);

    expect(
      search.proposals[0]?.replay.ceiling?.equals(
        search.budget.comparisonCost(search.perRunCost, 6),
      ),
    ).toBe(true);
    expect(search.fundedProposals(reached)).toBe(1);
    expect(
      search.plannedReplay(ReplayId.of('replay_one'), reached)?.runSubset,
    ).toEqual(reached);
  });

  it('lets what a candidate left unspent pay for the next iteration', () => {
    const runIds = searchRunIds();
    const search = afterCappedSeed(10, runIds)
      .acceptProposal(RUN, proposal('runbook'), null)
      .recordAgentSpend(RUN, ModelSpent.of([usd(0.11)], 0), later(1), runIds)
      .recordRunEnd(RUN, { failed: false, started: true }, later(1), runIds)
      .recordReplayEndState(
        ReplayId.of('replay_runbook'),
        'finished',
        { spent: usd(1), unpriced: 0, measured: 7 },
        later(2),
        runIds,
        false,
      );

    expect(search.current).toBe('searching');
    expect(search.iterations.map((each) => each.current)).toEqual([
      'ended',
      'wanted',
    ]);
    expect(search.fundedProposals(null)).toBe(1);
  });

  it('ends the search at its ceiling once the money left cannot pay for a candidate on the gate’s minimum', () => {
    const runIds = searchRunIds();
    const search = afterCappedSeed(10, runIds)
      .acceptProposal(RUN, proposal('runbook'), null)
      .recordAgentSpend(RUN, ModelSpent.of([usd(0.11)], 0), later(1), runIds)
      .recordRunEnd(RUN, { failed: false, started: true }, later(1), runIds)
      .recordReplayEndState(
        ReplayId.of('replay_runbook'),
        'finished',
        { spent: usd(2.5), unpriced: 0, measured: 14 },
        later(2),
        runIds,
        false,
      );

    expect(search.current).toBe('holding-out');
    expect(search.stopReason).toBe('ceiling-reached');
  });
});
