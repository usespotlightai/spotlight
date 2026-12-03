import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aSearch,
  aSet,
  NOW,
  replayedAs,
  replayFor,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import { controlSizingOf } from '@replays/domain/services/catastrophe-bound';
import {
  controlBoundOf,
  proofsOf,
} from '@replays/domain/services/search-proofs';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const TWO_A_SIDE = { candidate: 2, seed: 2 };

const SET = aSet(10);

const SIZING = controlSizingOf(0.107, 0.25, TWO_A_SIDE);

const TERSE = CandidateId.of('candidate_terse');

const searchWith = (): Search =>
  aSearch({ set: SET })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(10, 'USD'), unpriced: 0 },
      NOW,
      searchRunIds(),
      true,
    )
    .acceptProposal(
      RunId.of('search_run_1'),
      {
        candidateId: TERSE,
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    );

const seedOf = () =>
  replayedAs(
    replayFor(SET, 'replay_seed', 'candidate_live', null, true),
    () => 'completed',
  ).outcome();

const terseOf = (search: Search, failing: (original: string) => boolean) =>
  replayedAs(
    replayFor(
      SET,
      'replay_terse',
      'candidate_terse',
      search.split.searchedRuns,
    ),
    (original) => (failing(original) ? 'failed' : 'completed'),
  ).outcome();

describe('gate (b) of a search', () => {
  it('bounds the loss of a candidate on the searched tasks against the seed', () => {
    const search = searchWith();
    const searched = search.split.searched.length;

    expect(
      controlBoundOf(
        search,
        [seedOf(), terseOf(search, () => false)],
        TERSE,
        SIZING,
      ),
    ).toMatchObject({ tasks: searched, loss: 0, verdict: 'held' });
    expect(
      controlBoundOf(
        search,
        [seedOf(), terseOf(search, () => true)],
        TERSE,
        SIZING,
      ),
    ).toMatchObject({ tasks: searched, loss: 1, verdict: 'broken' });
  });

  it('leaves the pattern’s own tasks out of the control tasks', () => {
    const search = searchWith();
    const [first, second] = search.split.searched;
    const aim = PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash',
      gate: 'yes',
      tasks: [first.taskId, second.taskId],
      runs: [],
    });
    const pattern = new Set([first.runId.value, second.runId.value]);

    const bound = controlBoundOf(
      {
        aim,
        seed: search.seed,
        proposals: search.proposals,
        heldOut: search.heldOut,
        split: search.split,
      },
      [seedOf(), terseOf(search, (original) => pattern.has(original))],
      TERSE,
      SIZING,
    );

    expect(bound).toMatchObject({
      tasks: search.split.searched.length - 2,
      loss: 0,
    });
  });

  it('proves each proposal, with the pattern gate it was given', () => {
    const search = searchWith();
    const gate = {
      wins: 6,
      losses: 0,
      ties: 0,
      pValue: 1 / 64,
      candidates: 1,
      alpha: 0.05,
      passes: true,
      searchedDrop: 1,
      heldOutDrop: 1,
      fitted: false,
    };
    const proof = firstOf(
      proofsOf({
        search,
        replays: [seedOf()],
        sizing: SIZING,
        gates: new Map([[TERSE.value, gate]]),
      }),
    );

    expect(proof?.candidateId.equals(TERSE)).toBe(true);
    expect(proof?.pattern).toEqual(gate);
    expect(proof?.control).toMatchObject({
      tasks: 0,
      verdict: 'underpowered',
      needed: 7,
    });
  });
});
