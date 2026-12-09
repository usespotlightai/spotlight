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
  type ProvenSearch,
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

const BIG = aSet(30, 'set_big');

const recorded = (search: Search): Search =>
  search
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

const bigSearch = (): Search => recorded(aSearch({ set: BIG }));

const bigSeedOf = () =>
  replayedAs(
    replayFor(BIG, 'replay_seed', 'candidate_live', null, true),
    () => 'completed',
  ).outcome();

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

const terseOf = (
  search: Search,
  failing: (original: string) => boolean,
  set = SET,
) =>
  replayedAs(
    replayFor(
      set,
      'replay_terse',
      'candidate_terse',
      search.split.searchedRuns,
    ),
    (original) => (failing(original) ? 'failed' : 'completed'),
  ).outcome();

// Held out on its own replay: gate (b) reads only the held-out control tasks (R10-31).
const HELD = ReplayId.of('replay_terse_held');

const heldOutOf = (search: Search): ProvenSearch => ({
  aim: search.aim,
  seed: search.seed,
  proposals: search.proposals,
  heldOut: [{ candidateId: TERSE, replay: { replayId: HELD } }],
  split: search.split,
});

const heldOutReplayOf = (
  search: Search,
  failing: (original: string) => boolean,
) =>
  replayedAs(
    replayFor(BIG, HELD.value, 'candidate_terse', search.split.heldOutRuns),
    (original) => (failing(original) ? 'failed' : 'completed'),
  ).outcome();

describe('gate (b) of a search', () => {
  it('bounds the loss of a candidate on the held-out control tasks against the seed, never on the searched ones (R10-31)', () => {
    const search = bigSearch();
    const heldOut = search.split.heldOut.length;

    expect(heldOut).toBeGreaterThanOrEqual(SIZING.needed);
    expect(
      controlBoundOf(
        heldOutOf(search),
        [
          bigSeedOf(),
          terseOf(search, () => true, BIG),
          heldOutReplayOf(search, () => false),
        ],
        TERSE,
        SIZING,
      ),
    ).toMatchObject({ tasks: heldOut, loss: 0, verdict: 'held' });
    expect(
      controlBoundOf(
        heldOutOf(search),
        [
          bigSeedOf(),
          terseOf(search, () => false, BIG),
          heldOutReplayOf(search, () => true),
        ],
        TERSE,
        SIZING,
      ),
    ).toMatchObject({ tasks: heldOut, loss: 1, verdict: 'broken' });
  });

  it('is underpowered on a candidate never held out, however its searched replay did', () => {
    const search = searchWith();

    expect(
      controlBoundOf(
        search,
        [seedOf(), terseOf(search, () => true)],
        TERSE,
        SIZING,
      ),
    ).toMatchObject({ tasks: 0, verdict: 'underpowered' });
  });

  it('leaves the pattern’s own tasks out of the control tasks', () => {
    const search = bigSearch();
    const [first, second] = search.split.heldOut;
    const aim = PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash',
      gate: 'yes',
      tasks: [first.taskId, second.taskId],
      runs: [],
    });
    const pattern = new Set([first.runId.value, second.runId.value]);

    const bound = controlBoundOf(
      { ...heldOutOf(search), aim },
      [
        bigSeedOf(),
        heldOutReplayOf(search, (original) => pattern.has(original)),
      ],
      TERSE,
      SIZING,
    );

    expect(bound).toMatchObject({
      tasks: search.split.heldOut.length - 2,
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
        regressionLimit: { kind: 'written', max: 2 },
      }),
    );

    expect(proof?.candidateId.equals(TERSE)).toBe(true);
    expect(proof?.pattern).toEqual(gate);
    expect(proof?.regressionLimit).toEqual({ kind: 'written', max: 2 });
    expect(proof?.control).toMatchObject({
      tasks: 0,
      verdict: 'underpowered',
      needed: 7,
    });
  });
});
