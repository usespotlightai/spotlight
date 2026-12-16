import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  aSearch,
  aSet,
  BY,
  candidateOf,
  endOf,
  FINGERPRINT,
  later,
  measuresOf,
  NOW,
  REFERENCE_MET,
  slots,
} from '@replays/domain/replays.fake-spec';
import { chargeOf } from '@replays/domain/services/replay-charge';
import { scoresOf } from '@replays/domain/services/search-scores';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ChangeChecks } from '@replays/domain/value-objects/change-checks.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import {
  isReplayEndState,
  type ReplayEndState,
} from '@replays/domain/value-objects/replay-state';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const PASSED = ChangeChecks.of([
  {
    repository: 'api',
    state: 'passed',
    skip: null,
    failedAt: [],
    spent: ModelSpent.of([], 0),
  },
]);

const SET = aSet(10);

const SEED = 'replay_seed';

let next = 0;

const ids = (prefix: string) => () => RunId.of(`${prefix}_${next++}`);

type Pricing = (place: number) => number | null;

const replayed = (
  replay: Replay,
  concurrency: number,
  priced: Pricing,
): Replay => {
  let current = replay;
  let place = 0;

  while (current.hasWaiting) {
    current = current.reserving(
      slots(concurrency),
      ids('replay_run'),
      new Date(),
    );

    for (const entry of current.occupying) {
      const run = present(entry.run);
      const cost = priced(place++);

      current = current
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('completed'))
        .recordReview(run, PASSED, null, later(1))
        .measure(run, measuresOf(cost), later(2))
        .recordVerdict(run, REFERENCE_MET, later(3));
    }
  }

  return current;
};

const started = (
  search: Search,
  id: string,
  candidate: string,
  ceiling: Money,
  runSubset?: readonly RunId[],
): Replay =>
  Replay.start({
    judge: A_TEAM_JUDGE,
    id: ReplayId.of(id),
    set: SET.snapshot,
    candidate: candidateOf(id === SEED ? 'live' : 'searched', candidate)
      .asReplayed,
    baseline: id === SEED,
    ceiling,
    unpricedRate: search.ceilingSplit.perRun,
    at: NOW,
    by: BY,
    searchId: search.id,
    ...(runSubset ? { runSubset } : {}),
  });

const ended = (replay: Replay): ReplayEndState => {
  expect(replay.isDispatching).toBe(false);

  const current = replay.current;

  if (!isReplayEndState(current)) {
    throw new Error(`expected an ended replay, found ${current}`);
  }

  return current;
};

const searched = (
  budget: ReturnType<typeof aBudget>,
  priced: Pricing,
  agentSpend: (iteration: number) => ModelSpent,
): Search => {
  const runIds = ids('search_run');
  let search = aSearch({ set: SET, budget });
  const seed = replayed(
    started(search, SEED, 'candidate_live', search.ceilingSplit.seed),
    budget.concurrency,
    priced,
  );
  const replays = [seed];

  search = search.recordReplayEndState(
    seed.id,
    ended(seed),
    chargeOf(seed),
    later(3),
    runIds,
    true,
  );

  while (search.wantedIteration) {
    const iteration = search.wantedIteration;
    const run = iteration.runId;

    if (!run) {
      throw new Error('a requested iteration has no agent run');
    }
    const proposed: Replay[] = [];

    search = search.queueRun(run);
    for (let each = 0; search.fundedProposals(null) > 0; each += 1) {
      const name = `c${iteration.number}-${each}`;
      const replayId = ReplayId.of(`replay_${name}`);

      search = search.acceptProposal(
        run,
        {
          candidateId: CandidateId.of(`candidate_${name}`),
          name: CandidateName.searched(name),
          replayId,
        },
        null,
      );

      const terms = present(search.plannedReplay(replayId, null));

      proposed.push(
        replayed(
          started(
            search,
            replayId.value,
            `candidate_${name}`,
            terms.ceiling,
            terms.runSubset ?? undefined,
          ),
          budget.concurrency,
          priced,
        ),
      );
    }
    search = search
      .recordRunEnd(run, { failed: false, started: true }, later(4), runIds)
      .recordAgentSpend(run, agentSpend(iteration.number), later(4), runIds);
    for (const replay of proposed) {
      replays.push(replay);
      search = search.recordReplayEndState(
        replay.id,
        ended(replay),
        chargeOf(replay),
        later(5),
        runIds,
        true,
      );
    }
  }

  if (search.wantsHoldingOut) {
    search = search.heldOutFrom(
      scoresOf(
        search,
        replays.map((each) => each.outcome()),
        0.05,
      ),
      () => ReplayId.of(`held_out_${next++}`),
      later(6),
    );
    for (const heldOut of search.heldOut) {
      const terms = present(
        search.plannedReplay(heldOut.replay.replayId, null),
      );
      const replay = replayed(
        started(
          search,
          heldOut.replay.replayId.value,
          heldOut.candidateId.value,
          terms.ceiling,
          terms.runSubset ?? undefined,
        ),
        budget.concurrency,
        priced,
      );

      search = search.recordReplayEndState(
        replay.id,
        ended(replay),
        chargeOf(replay),
        later(7),
        runIds,
        true,
      );
    }
  }

  return search;
};

const BUDGETS = [
  aBudget({ iterations: 1, perIteration: 1, ceiling: 5 }),
  aBudget({ iterations: 3, perIteration: 2, ceiling: 20, concurrency: 2 }),
  aBudget({ iterations: 5, perIteration: 3, ceiling: 40, concurrency: 10 }),
  aBudget({ iterations: 10, perIteration: 5, ceiling: 100 }),
];

describe('a search’s ceiling', () => {
  it.for(BUDGETS)(
    'is never passed in $iterations iterations of $perIteration replays while each replay run and agent run costs at most its share, unpriced ones charged in full',
    { timeout: 20_000 },
    (budget) => {
      const share = aSearch({ set: SET, budget }).ceilingSplit;

      for (const unpricedEvery of [0, 3, 1]) {
        const search = searched(
          budget,
          (place) =>
            unpricedEvery > 0 && place % unpricedEvery === 0
              ? null
              : share.perRun.amount,
          (iteration) =>
            iteration % 2 === 0
              ? ModelSpent.of([], 1)
              : ModelSpent.of([share.agentRun], 0),
        );

        expect(search.isActive).toBe(false);
        expect(search.iterations.length).toBeGreaterThan(0);
        expect(search.heldOut.length).toBeGreaterThan(0);
        expect(search.spent.isWithin(budget.ceiling)).toBe(true);
      }
    },
  );

  it('is passed by at most what one agent run spent past its share, since it learns an agent run’s spend only after it ran', () => {
    for (const budget of BUDGETS) {
      const share = aSearch({ set: SET, budget }).ceilingSplit;
      const greedy = Money.of(share.agentRun.amount * 3, 'USD');
      const search = searched(
        budget,
        () => share.perRun.amount,
        (iteration) =>
          ModelSpent.of(
            [iteration === budget.iterations ? greedy : share.agentRun],
            0,
          ),
      );

      const overshoot = Money.of(greedy.amount - share.agentRun.amount, 'USD');

      expect(search.spent.isWithin(budget.ceiling.plus(overshoot))).toBe(true);
    }
  });
});
